package io.github.alessandrorossato.florabase;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import androidx.appcompat.app.AppCompatActivity;
import androidx.camera.core.Camera;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.Preview;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.ReaderException;
import com.google.zxing.Result;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import java.nio.ByteBuffer;
import java.util.Collections;
import java.util.EnumMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Full-screen back-camera QR reader. Frames are decoded in memory (luminance plane only) and
 * dropped; nothing is written to disk or sent anywhere. Returns the first decoded text.
 */
public class QrScanActivity extends AppCompatActivity {

    static final String EXTRA_VALUE = "value";
    static final int RESULT_NO_CAMERA = RESULT_FIRST_USER + 1;
    static final int RESULT_UNAVAILABLE = RESULT_FIRST_USER + 2;
    /** labelRoute() rejects anything over 400 characters; never pass very large payloads to the WebView. */
    private static final int MAX_VALUE_LENGTH = 2048;

    private final AtomicBoolean done = new AtomicBoolean(false);
    private final QRCodeReader reader = new QRCodeReader();
    private final Map<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class);
    private ExecutorService analysisExecutor;
    private Camera camera;
    private boolean torchOn = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_qr_scan);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        hints.put(DecodeHintType.POSSIBLE_FORMATS, Collections.singletonList(BarcodeFormat.QR_CODE));
        hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
        analysisExecutor = Executors.newSingleThreadExecutor();

        Button cancel = findViewById(R.id.qr_scan_cancel);
        cancel.setOnClickListener(view -> finishWith(RESULT_CANCELED, null));
        Button torch = findViewById(R.id.qr_scan_torch);
        torch.setOnClickListener(view -> toggleTorch(torch));

        PreviewView previewView = findViewById(R.id.qr_scan_preview);
        ListenableFuture<ProcessCameraProvider> future = ProcessCameraProvider.getInstance(this);
        future.addListener(
            () -> {
                try {
                    bindCamera(future.get(), previewView, torch);
                } catch (Exception error) {
                    finishWith(RESULT_UNAVAILABLE, null);
                }
            },
            ContextCompat.getMainExecutor(this)
        );
    }

    private void bindCamera(ProcessCameraProvider provider, PreviewView previewView, Button torch)
        throws Exception {
        if (isFinishing()) {
            return;
        }
        if (!provider.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA)) {
            finishWith(RESULT_NO_CAMERA, null);
            return;
        }
        Preview preview = new Preview.Builder().build();
        preview.setSurfaceProvider(previewView.getSurfaceProvider());
        ImageAnalysis analysis = new ImageAnalysis.Builder()
            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
            .build();
        analysis.setAnalyzer(analysisExecutor, this::analyze);
        provider.unbindAll();
        camera = provider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis);
        torch.setVisibility(camera.getCameraInfo().hasFlashUnit() ? View.VISIBLE : View.GONE);
    }

    private void toggleTorch(Button torch) {
        if (camera == null) {
            return;
        }
        torchOn = !torchOn;
        camera.getCameraControl().enableTorch(torchOn);
        torch.setText(torchOn ? R.string.qr_scan_torch_off : R.string.qr_scan_torch_on);
    }

    private void analyze(ImageProxy image) {
        try {
            if (done.get()) {
                return;
            }
            ImageProxy.PlaneProxy plane = image.getPlanes()[0];
            int width = image.getWidth();
            int height = image.getHeight();
            int rowStride = plane.getRowStride();
            ByteBuffer buffer = plane.getBuffer();
            byte[] luminance = new byte[width * height];
            for (int row = 0; row < height; row++) {
                buffer.position(row * rowStride);
                buffer.get(luminance, row * width, width);
            }
            PlanarYUVLuminanceSource source =
                new PlanarYUVLuminanceSource(luminance, width, height, 0, 0, width, height, false);
            try {
                Result result = reader.decode(new BinaryBitmap(new HybridBinarizer(source)), hints);
                String text = result.getText();
                if (text != null && done.compareAndSet(false, true)) {
                    String value = text.length() > MAX_VALUE_LENGTH ? text.substring(0, MAX_VALUE_LENGTH) : text;
                    runOnUiThread(() -> finishWith(RESULT_OK, value));
                }
            } catch (ReaderException notFound) {
                // No QR code in this frame; keep scanning.
            } finally {
                reader.reset();
            }
        } catch (Exception ignored) {
            // A malformed frame is skipped; the next one is analysed.
        } finally {
            image.close();
        }
    }

    private void finishWith(int resultCode, String value) {
        if (isFinishing()) {
            return;
        }
        if (value != null) {
            Intent data = new Intent();
            data.putExtra(EXTRA_VALUE, value);
            setResult(resultCode, data);
        } else {
            setResult(resultCode);
        }
        finish();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (analysisExecutor != null) {
            analysisExecutor.shutdown();
        }
    }
}
