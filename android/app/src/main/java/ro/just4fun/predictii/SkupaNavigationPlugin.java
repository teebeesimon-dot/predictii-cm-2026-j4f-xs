package ro.just4fun.predictii;

import android.net.Uri;

import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Keep the Closed Testing origin inside Capacitor's WebView.
 * Capacitor's default policy can hand external navigations to Chrome.
 */
@CapacitorPlugin(name = "SkupaNavigation")
public class SkupaNavigationPlugin extends Plugin {
    private static final String APP_HOST = "test.skupa.ro";

    @Override
    public Boolean shouldOverrideLoad(Uri url) {
        if ("https".equalsIgnoreCase(url.getScheme())
                && APP_HOST.equalsIgnoreCase(url.getHost())) {
            return false;
        }
        return null;
    }
}
