package io.github.alessandrorossato.florabase;

import android.os.Bundle;
import android.webkit.WebSettings;
import com.getcapacitor.BridgeActivity;
import java.io.File;

public class MainActivity extends BridgeActivity {

    private static void deleteRecursively(File target) {
        if (target == null || !target.exists()) {
            return;
        }
        File[] children = target.listFiles();
        if (children != null) {
            for (File child : children) {
                deleteRecursively(child);
            }
        }
        // Best-effort cleanup of ephemeral shared cache files.
        target.delete();
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Delete any previously exported/shared files in cache/shared/ on app start.
        deleteRecursively(new File(getCacheDir(), "shared"));
        // MOBILE-006: age-based cleanup for WebView camera captures (>1h) and shared-in (>24h).
        IncomingSharePlugin.sweepStaleFiles(this);

        registerPlugin(SecureTokenPlugin.class);
        registerPlugin(WebPrintPlugin.class);
        registerPlugin(QrScannerPlugin.class);
        registerPlugin(IncomingSharePlugin.class);
        super.onCreate(savedInstanceState);
        // No EdgeToEdge.enable() (Capacitor 9 template): Android 15+ is edge-to-edge anyway, and on
        // older versions it would hide the status bar colour set from the app (systemBars.ts).

        // Debug builds only: permit mixed-content fetch() from the bundled https://localhost
        // WebView to local HTTP dev servers (e.g. http://10.0.2.2:5173). Release builds always
        // enforce allowMixedContent=false (capacitor.config.ts) and cleartextTrafficPermitted=false
        // (src/main/res/xml/network_security_config.xml).
        if (BuildConfig.DEBUG && getBridge() != null && getBridge().getWebView() != null) {
            getBridge()
                .getWebView()
                .getSettings()
                .setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        IncomingSharePlugin.sweepStaleFiles(this);
    }
}
