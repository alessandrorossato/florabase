package io.github.alessandrorossato.florabase;

import android.graphics.Color;
import android.view.View;
import android.view.Window;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Gives the area behind the system bars the colour of the app's header (systemBars.ts).
 *
 * <p>From Android 15 the bars are transparent and Android ignores a status bar colour: what shows
 * behind them is the window's own background, which Capacitor leaves around the WebView.
 */
@CapacitorPlugin(name = "BarColour")
public class BarColourPlugin extends Plugin {

    private Integer colour;
    private boolean lightIcons;

    @PluginMethod
    public void set(PluginCall call) {
        final int parsed;
        try {
            parsed = Color.parseColor(call.getString("color", ""));
        } catch (IllegalArgumentException | StringIndexOutOfBoundsException error) {
            call.reject("A #rrggbb colour is required.");
            return;
        }
        final boolean light = Boolean.TRUE.equals(call.getBoolean("lightIcons", true));
        getBridge().executeOnMainThread(() -> {
            colour = parsed;
            lightIcons = light;
            apply();
            call.resolve();
        });
    }

    /** Capacitor puts the theme's background back after a configuration change, in a posted task. */
    void applyAfterConfigurationChange() {
        if (colour != null && getActivity() != null) {
            getActivity().getWindow().getDecorView().post(this::apply);
        }
    }

    private void apply() {
        if (colour == null || getActivity() == null) {
            return;
        }
        Window window = getActivity().getWindow();
        View decor = window.getDecorView();
        decor.setBackgroundColor(colour);
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, decor);
        bars.setAppearanceLightStatusBars(!lightIcons);
        bars.setAppearanceLightNavigationBars(!lightIcons);
    }
}
