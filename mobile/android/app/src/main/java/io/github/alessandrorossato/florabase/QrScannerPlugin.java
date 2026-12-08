package io.github.alessandrorossato.florabase;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.app.ActivityCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Reads one QR code with the back camera (CameraX + ZXing core, no Play Services) and returns
 * the raw text only. The web layer validates it with labelRoute(); nothing here interprets,
 * stores or sends the code or any camera frame. CAMERA is requested only from scan(), i.e.
 * when the user taps Scan, never at startup.
 */
@CapacitorPlugin(
    name = "QrScanner",
    permissions = { @Permission(alias = "camera", strings = { Manifest.permission.CAMERA }) }
)
public class QrScannerPlugin extends Plugin {

    /** Fixed launcher-shortcut actions: never carry a URL or data. */
    static final String ACTION_SCAN_LABEL = "io.github.alessandrorossato.florabase.SCAN_LABEL";
    static final String ACTION_FIELD_CAPTURE = "io.github.alessandrorossato.florabase.FIELD_CAPTURE";

    private String pendingLaunchAction = null;

    @Override
    public void load() {
        Activity activity = getActivity();
        if (activity != null && takeLaunchAction(activity.getIntent()) != null) {
            // Do not re-trigger the shortcut action if the activity is recreated with the same intent.
            activity.setIntent(new Intent(Intent.ACTION_MAIN));
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        String action = takeLaunchAction(intent);
        if (action != null) {
            JSObject data = new JSObject();
            data.put("action", action);
            notifyListeners("launchAction", data);
        }
    }

    private String takeLaunchAction(Intent intent) {
        if (intent == null) {
            return null;
        }
        String intentAction = intent.getAction();
        if (ACTION_SCAN_LABEL.equals(intentAction)) {
            pendingLaunchAction = "scan";
            return "scan";
        }
        if (ACTION_FIELD_CAPTURE.equals(intentAction)) {
            pendingLaunchAction = "field_capture";
            return "field_capture";
        }
        return null;
    }

    /** Returns {action: "scan" | "field_capture"} once after a launcher shortcut opened the app, else {}. */
    @PluginMethod
    public void consumeLaunchAction(PluginCall call) {
        JSObject result = new JSObject();
        if (pendingLaunchAction != null) {
            result.put("action", pendingLaunchAction);
            pendingLaunchAction = null;
        }
        call.resolve(result);
    }

    @PluginMethod
    public void scan(PluginCall call) {
        if (getActivity() == null) {
            call.reject("The camera is unavailable right now.", "UNAVAILABLE");
            return;
        }
        PackageManager pm = getContext().getPackageManager();
        if (!pm.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
            call.reject("This device has no camera.", "NO_CAMERA");
            return;
        }
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            requestPermissionForAlias("camera", call, "cameraPermissionResult");
            return;
        }
        launchScanner(call);
    }

    @PermissionCallback
    private void cameraPermissionResult(PluginCall call) {
        if (getPermissionState("camera") == PermissionState.GRANTED) {
            launchScanner(call);
            return;
        }
        boolean permanent =
            getActivity() == null ||
            !ActivityCompat.shouldShowRequestPermissionRationale(getActivity(), Manifest.permission.CAMERA);
        JSObject data = new JSObject();
        data.put("permanent", permanent);
        call.reject("Camera permission was declined.", "PERMISSION_DENIED", data);
    }

    private void launchScanner(PluginCall call) {
        Intent intent = new Intent(getContext(), QrScanActivity.class);
        startActivityForResult(call, intent, "scanResult");
    }

    @ActivityCallback
    private void scanResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        int code = result.getResultCode();
        Intent data = result.getData();
        if (code == Activity.RESULT_OK && data != null) {
            String value = data.getStringExtra(QrScanActivity.EXTRA_VALUE);
            if (value != null) {
                JSObject out = new JSObject();
                out.put("value", value);
                call.resolve(out);
                return;
            }
        }
        if (code == QrScanActivity.RESULT_NO_CAMERA) {
            call.reject("This device has no back camera.", "NO_CAMERA");
            return;
        }
        if (code == QrScanActivity.RESULT_UNAVAILABLE) {
            call.reject("The camera could not be opened.", "UNAVAILABLE");
            return;
        }
        JSObject cancelled = new JSObject();
        cancelled.put("cancelled", true);
        call.resolve(cancelled);
    }

    /** Opens this app's page in Android settings, where a permanently denied permission is re-enabled. */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent intent = new Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", getContext().getPackageName(), null)
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("Android settings could not be opened.", "UNAVAILABLE");
        }
    }
}
