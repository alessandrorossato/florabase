package io.github.alessandrorossato.florabase;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.OpenableColumns;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/**
 * MOBILE-006: receives a single shared image (ACTION_SEND, image/*) from Android, validates the
 * content:// URI, magic bytes (JPEG/PNG/WebP) and 25 MiB cap on a single background executor
 * (never blocking the main thread), copies it into app-private cache/shared-in/, and hands only
 * the staged cache path to JS once. Never echoes the source URI and never auto-uploads. Also runs
 * age-based cleanup for shared-in/ and WebView camera captures on the same background executor.
 */
@CapacitorPlugin(name = "IncomingShare")
public class IncomingSharePlugin extends Plugin {

    static final String SHARED_IN_DIR = "shared-in";
    static final long MAX_BYTES = 25L * 1024L * 1024L;
    static final long CAPTURE_MAX_AGE_MS = 60L * 60L * 1000L;
    static final long SHARED_IN_MAX_AGE_MS = 24L * 60L * 60L * 1000L;

    private static final int COPY_BUFFER_BYTES = 64 * 1024;
    private static final Pattern CAPTURE_FILE_PATTERN = Pattern.compile(
        "^JPEG_[0-9]{8}_[0-9]{6}_[0-9]+\\.jpg$"
    );
    private static final Pattern UUID_PATTERN = Pattern.compile(
        "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
    );

    private static final ExecutorService IO_EXECUTOR = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "florabase-incoming-share-io");
        thread.setDaemon(true);
        return thread;
    });

    private static final Object LOCK = new Object();
    private static long stagingGeneration = 0L;
    private static boolean stagingInProgress = false;
    private static StagedShare pendingDelivery = null;
    private static String pendingRejection = null;
    private static String activeStagedId = null;
    private static String activeStagedFilename = null;

    private static final class StagedShare {

        final String id;
        final String stagedFilename;
        final String filePath;
        final String filename;
        final String mimeType;
        final long sizeBytes;

        StagedShare(
            String id,
            String stagedFilename,
            String filePath,
            String filename,
            String mimeType,
            long sizeBytes
        ) {
            this.id = id;
            this.stagedFilename = stagedFilename;
            this.filePath = filePath;
            this.filename = filename;
            this.mimeType = mimeType;
            this.sizeBytes = sizeBytes;
        }
    }

    @Override
    public void load() {
        Activity activity = getActivity();
        if (activity != null && isShareIntent(activity.getIntent())) {
            enqueueShareIntent(activity.getIntent());
            // Clear the share intent so activity recreation never replays it.
            activity.setIntent(new Intent(Intent.ACTION_MAIN));
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (isShareIntent(intent)) {
            enqueueShareIntent(intent);
        }
    }

    private static boolean isShareIntent(Intent intent) {
        return intent != null && Intent.ACTION_SEND.equals(intent.getAction());
    }

    @SuppressWarnings("deprecation")
    private static Uri extractStreamUri(Intent intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
        }
        return intent.getParcelableExtra(Intent.EXTRA_STREAM);
    }

    /**
     * Validates intent metadata on the main thread and offloads ContentResolver reads and copy
     * to IO_EXECUTOR so slow/cloud providers never block the UI thread or trigger an ANR.
     */
    private void enqueueShareIntent(Intent intent) {
        Context context = getContext();
        if (context == null) {
            finishRejection(-1L, "unreadable");
            return;
        }

        Uri streamUri = extractStreamUri(intent);
        if (streamUri == null || !"content".equalsIgnoreCase(streamUri.getScheme())) {
            long gen;
            synchronized (LOCK) {
                gen = ++stagingGeneration;
                stagingInProgress = false;
            }
            finishRejection(gen, "unsupported_uri");
            return;
        }

        String intentMime = normalizeMime(intent.getType());
        Context appContext = context.getApplicationContext();
        long generation;
        synchronized (LOCK) {
            generation = ++stagingGeneration;
            stagingInProgress = true;
            pendingDelivery = null;
            pendingRejection = null;
        }

        IO_EXECUTOR.execute(() -> stageShareInBackground(appContext, streamUri, intentMime, generation));
    }

    private void stageShareInBackground(
        Context context,
        Uri streamUri,
        String intentMime,
        long generation
    ) {
        ContentResolver resolver = context.getContentResolver();
        String declaredMime = normalizeMime(resolver.getType(streamUri));
        if (declaredMime != null && !declaredMime.startsWith("image/")) {
            finishRejection(generation, "non_image");
            return;
        }

        String displayName = null;
        long declaredSize = -1L;
        try (
            Cursor cursor = resolver.query(
                streamUri,
                new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE },
                null,
                null,
                null
            )
        ) {
            if (cursor != null && cursor.moveToFirst()) {
                int nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (nameIndex >= 0 && !cursor.isNull(nameIndex)) {
                    displayName = cursor.getString(nameIndex);
                }
                int sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE);
                if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) {
                    declaredSize = cursor.getLong(sizeIndex);
                }
            }
        } catch (Exception ignored) {
            // Fall back to stream-only inspection if the provider omits metadata.
        }

        if (declaredSize > MAX_BYTES) {
            finishRejection(generation, "too_large");
            return;
        }

        File sharedInDir = new File(context.getCacheDir(), SHARED_IN_DIR);
        if (!sharedInDir.exists() && !sharedInDir.mkdirs()) {
            finishRejection(generation, "unreadable");
            return;
        }

        File tempFile = null;
        try (InputStream input = resolver.openInputStream(streamUri)) {
            if (input == null) {
                finishRejection(generation, "unreadable");
                return;
            }

            byte[] header = new byte[12];
            int headerRead = readFully(input, header);
            if (headerRead <= 0) {
                finishRejection(generation, "unreadable");
                return;
            }

            String detectedMime = sniffImageMime(header, headerRead);
            if (detectedMime == null) {
                boolean claimedImage =
                    (declaredMime != null && declaredMime.startsWith("image/")) ||
                    (intentMime != null && intentMime.startsWith("image/"));
                finishRejection(generation, claimedImage ? "unsupported_format" : "non_image");
                return;
            }

            String ext = extensionForMime(detectedMime);
            String id = UUID.randomUUID().toString();
            String stagedFilename = id + ext;
            tempFile = new File(sharedInDir, stagedFilename);

            long totalBytes = 0L;
            try (FileOutputStream output = new FileOutputStream(tempFile)) {
                output.write(header, 0, headerRead);
                totalBytes += headerRead;

                byte[] buffer = new byte[COPY_BUFFER_BYTES];
                int n;
                while ((n = input.read(buffer)) != -1) {
                    totalBytes += n;
                    if (totalBytes > MAX_BYTES) {
                        output.close();
                        tempFile.delete();
                        finishRejection(generation, "too_large");
                        return;
                    }
                    output.write(buffer, 0, n);
                }
                output.flush();
            }

            String safeFilename = sanitizeFilename(displayName, ext);
            StagedShare staged = new StagedShare(
                id,
                stagedFilename,
                tempFile.getAbsolutePath(),
                safeFilename,
                detectedMime,
                totalBytes
            );

            String previousFilename;
            synchronized (LOCK) {
                if (generation != stagingGeneration) {
                    // Superseded by a newer share or cleared on sign-out / trust loss.
                    deleteQuietly(tempFile);
                    return;
                }
                previousFilename = activeStagedFilename;
                stagingInProgress = false;
                pendingDelivery = staged;
                pendingRejection = null;
                activeStagedId = id;
                activeStagedFilename = stagedFilename;
            }
            if (previousFilename != null && !previousFilename.equals(stagedFilename)) {
                deleteQuietly(new File(sharedInDir, previousFilename));
            }
            notifyListeners("incomingShare", new JSObject());
        } catch (Exception error) {
            if (tempFile != null) {
                deleteQuietly(tempFile);
            }
            finishRejection(generation, "unreadable");
        }
    }

    private void finishRejection(long generation, String code) {
        synchronized (LOCK) {
            if (generation >= 0L && generation != stagingGeneration) {
                return;
            }
            stagingInProgress = false;
            pendingDelivery = null;
            pendingRejection = code;
        }
        notifyListeners("incomingShare", new JSObject());
    }

    /** Returns the pending staged share (staged cache path only, never source URI) or rejection once. */
    @PluginMethod
    public void consumePendingShare(PluginCall call) {
        StagedShare staged;
        String rejection;
        synchronized (LOCK) {
            if (stagingInProgress) {
                call.resolve(new JSObject());
                return;
            }
            staged = pendingDelivery;
            rejection = pendingRejection;
            pendingDelivery = null;
            pendingRejection = null;
        }
        JSObject result = new JSObject();
        if (staged != null) {
            result.put("id", staged.id);
            result.put("filePath", staged.filePath);
            result.put("filename", staged.filename);
            result.put("mimeType", staged.mimeType);
            result.put("sizeBytes", staged.sizeBytes);
        } else if (rejection != null) {
            result.put("rejected", rejection);
        }
        call.resolve(result);
    }

    /** Deletes a staged shared-in file after use, cancel, sign-out, or trust loss. */
    @PluginMethod
    public void clearPendingShare(PluginCall call) {
        String requestedId = call.getString("id");
        Context context = getContext();
        File sharedInDir = context != null ? new File(context.getCacheDir(), SHARED_IN_DIR) : null;

        String filenameToDelete = null;
        synchronized (LOCK) {
            if (requestedId == null || requestedId.isEmpty()) {
                stagingGeneration++;
                stagingInProgress = false;
                filenameToDelete = activeStagedFilename;
                pendingDelivery = null;
                pendingRejection = null;
                activeStagedId = null;
                activeStagedFilename = null;
            } else if (UUID_PATTERN.matcher(requestedId).matches()) {
                if (requestedId.equals(activeStagedId)) {
                    filenameToDelete = activeStagedFilename;
                    activeStagedId = null;
                    activeStagedFilename = null;
                }
                if (pendingDelivery != null && requestedId.equals(pendingDelivery.id)) {
                    pendingDelivery = null;
                }
            }
        }

        final String toDelete = filenameToDelete;
        final String fallbackId = requestedId;
        if (sharedInDir != null) {
            IO_EXECUTOR.execute(() -> {
                if (toDelete != null) {
                    deleteQuietly(new File(sharedInDir, toDelete));
                } else if (fallbackId != null && UUID_PATTERN.matcher(fallbackId).matches()) {
                    for (String ext : new String[] { ".jpg", ".png", ".webp" }) {
                        deleteQuietly(new File(sharedInDir, fallbackId + ext));
                    }
                }
            });
        }
        call.resolve();
    }

    /** Best-effort deletion of a WebView camera capture temp file (JPEG_*.jpg) in app Pictures/. */
    @PluginMethod
    public void deleteCapturedTempFile(PluginCall call) {
        String filename = call.getString("filename");
        Context context = getContext();
        if (context != null && filename != null && CAPTURE_FILE_PATTERN.matcher(filename).matches()) {
            Context appContext = context.getApplicationContext();
            IO_EXECUTOR.execute(() -> {
                File picturesDir = appContext.getExternalFilesDir(Environment.DIRECTORY_PICTURES);
                if (picturesDir != null) {
                    deleteQuietly(new File(picturesDir, filename));
                }
            });
        }
        call.resolve();
    }

    /**
     * Age-based sweep scheduled onto IO_EXECUTOR from MainActivity onCreate and onResume:
     * - deletes WebView capture temp files (JPEG_*.jpg) older than 1 hour
     * - deletes cache/shared-in/ files older than 24 hours, preserving the active pending share.
     */
    static void sweepStaleFiles(Context context) {
        if (context == null) {
            return;
        }
        Context appContext = context.getApplicationContext();
        IO_EXECUTOR.execute(() -> sweepStaleFilesInternal(appContext));
    }

    private static void sweepStaleFilesInternal(Context context) {
        long now = System.currentTimeMillis();

        File picturesDir = context.getExternalFilesDir(Environment.DIRECTORY_PICTURES);
        if (picturesDir != null && picturesDir.isDirectory()) {
            File[] captures = picturesDir.listFiles();
            if (captures != null) {
                for (File file : captures) {
                    if (
                        file.isFile() &&
                        CAPTURE_FILE_PATTERN.matcher(file.getName()).matches() &&
                        now - file.lastModified() > CAPTURE_MAX_AGE_MS
                    ) {
                        deleteQuietly(file);
                    }
                }
            }
        }

        String protectedName;
        synchronized (LOCK) {
            protectedName = activeStagedFilename;
        }
        File sharedInDir = new File(context.getCacheDir(), SHARED_IN_DIR);
        if (sharedInDir.isDirectory()) {
            File[] stagedFiles = sharedInDir.listFiles();
            if (stagedFiles != null) {
                for (File file : stagedFiles) {
                    if (
                        file.isFile() &&
                        !file.getName().equals(protectedName) &&
                        now - file.lastModified() > SHARED_IN_MAX_AGE_MS
                    ) {
                        deleteQuietly(file);
                    }
                }
            }
        }
    }

    private static int readFully(InputStream input, byte[] target) throws IOException {
        int offset = 0;
        while (offset < target.length) {
            int count = input.read(target, offset, target.length - offset);
            if (count == -1) {
                break;
            }
            offset += count;
        }
        return offset;
    }

    private static String sniffImageMime(byte[] header, int length) {
        if (
            length >= 3 &&
            (header[0] & 0xFF) == 0xFF &&
            (header[1] & 0xFF) == 0xD8 &&
            (header[2] & 0xFF) == 0xFF
        ) {
            return "image/jpeg";
        }
        if (
            length >= 8 &&
            (header[0] & 0xFF) == 0x89 &&
            header[1] == 'P' &&
            header[2] == 'N' &&
            header[3] == 'G' &&
            header[4] == '\r' &&
            header[5] == '\n' &&
            header[6] == 0x1A &&
            header[7] == '\n'
        ) {
            return "image/png";
        }
        if (
            length >= 12 &&
            header[0] == 'R' &&
            header[1] == 'I' &&
            header[2] == 'F' &&
            header[3] == 'F' &&
            header[8] == 'W' &&
            header[9] == 'E' &&
            header[10] == 'B' &&
            header[11] == 'P'
        ) {
            return "image/webp";
        }
        return null;
    }

    private static String extensionForMime(String mime) {
        if ("image/png".equals(mime)) {
            return ".png";
        }
        if ("image/webp".equals(mime)) {
            return ".webp";
        }
        return ".jpg";
    }

    private static String normalizeMime(String raw) {
        if (raw == null) {
            return null;
        }
        int semi = raw.indexOf(';');
        String base = (semi >= 0 ? raw.substring(0, semi) : raw).trim().toLowerCase(Locale.ROOT);
        return base.isEmpty() ? null : base;
    }

    private static String sanitizeFilename(String rawName, String ext) {
        String cleaned = "";
        if (rawName != null) {
            String leaf = rawName;
            int slash = Math.max(leaf.lastIndexOf('/'), leaf.lastIndexOf('\\'));
            if (slash >= 0) {
                leaf = leaf.substring(slash + 1);
            }
            StringBuilder sb = new StringBuilder(leaf.length());
            for (int i = 0; i < leaf.length(); i++) {
                char c = leaf.charAt(i);
                if (c >= 0x20 && c != 0x7F) {
                    sb.append(c);
                }
            }
            cleaned = sb.toString().trim().replaceAll("\\s+", " ");
        }
        if (cleaned.isEmpty() || ".".equals(cleaned) || "..".equals(cleaned)) {
            cleaned = "shared-photo" + ext;
        }
        if (cleaned.length() > 120) {
            cleaned = cleaned.substring(0, 120 - ext.length()) + ext;
        }
        return cleaned;
    }

    private static void deleteQuietly(File file) {
        if (file != null && file.exists()) {
            file.delete();
        }
    }
}
