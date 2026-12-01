package cn.lazyfrog.app;

import java.net.URI;
import java.util.Locale;

/** Keep web authentication in the existing HTTPS origin; never expose a JS bridge. */
public final class AppPolicy {
    public static final String HOME = "https://lazyfrog.cn/";
    public static final int MAX_IMAGE_BYTES = 2 * 1024 * 1024;
    public static final int MAX_EXPORT_BYTES = 10 * 1024 * 1024;

    private AppPolicy() { }

    public static boolean isTrusted(String value) {
        if (value == null) return false;
        try {
            URI uri = new URI(value);
            return "https".equalsIgnoreCase(uri.getScheme())
                && "lazyfrog.cn".equalsIgnoreCase(uri.getHost())
                && uri.getRawUserInfo() == null
                && (uri.getPort() == -1 || uri.getPort() == 443);
        } catch (Exception ignored) {
            return false;
        }
    }

    public static boolean canOpenExternal(String value, boolean gesture) {
        if (!gesture || value == null) return false;
        try {
            URI uri = new URI(value);
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            if (scheme.equals("https") || scheme.equals("http"))
                return uri.getHost() != null && uri.getRawUserInfo() == null;
            return (scheme.equals("tel") || scheme.equals("mailto"))
                && uri.getRawSchemeSpecificPart() != null && !uri.getRawSchemeSpecificPart().isEmpty();
        } catch (Exception ignored) {
            return false;
        }
    }

    public static String imageMime(String value) {
        if (value == null || value.length() > MAX_IMAGE_BYTES * 4 / 3 + 128) return null;
        for (String mime : new String[] { "image/png", "image/jpeg", "image/webp" })
            if (value.startsWith("data:" + mime + ";base64,")) return mime;
        return null;
    }
}
