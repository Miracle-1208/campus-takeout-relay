package cn.lazyfrog.app;

public final class AppPolicyTest {
    private static int assertions;
    private static void check(boolean value, String name) {
        assertions++;
        if (!value) throw new AssertionError(name);
    }
    public static void main(String[] args) {
        for (String url : new String[] { "https://lazyfrog.cn/", "https://lazyfrog.cn/#/login",
                "https://lazyfrog.cn:443/api/export", "https://LAZYFROG.CN/js/app.js" })
            check(AppPolicy.isTrusted(url), "Expected same origin: " + url);
        for (String url : new String[] { null, "", "https://lazyfrog.cn.evil.test/", "https://evil.test/?lazyfrog.cn",
                "https://lazyfrog.cn@evil.test/", "https://evil.test@lazyfrog.cn/", "https://lazyfrog.cn:444/",
                "https://lazyfrog.cn./", "https://www.lazyfrog.cn/", "http://lazyfrog.cn/", "//lazyfrog.cn/",
                "javascript:alert(1)", "file:///etc/passwd", "content://test/private", "https://lazyfrog.cn\\@evil.test/" })
            check(!AppPolicy.isTrusted(url), "Must reject untrusted URL: " + url);
        check(!AppPolicy.canOpenExternal("https://example.com", false), "Block automatic external launches");
        check(AppPolicy.canOpenExternal("https://example.com", true), "Allow a user clicked HTTPS link");
        check(AppPolicy.canOpenExternal("tel:123456", true), "Allow a user clicked phone number");
        for (String url : new String[] { "intent://example", "file:///tmp/x", "javascript:alert(1)",
                "content://private", "data:text/html,hello", "https://user:pass@example.com/", "tel:" })
            check(!AppPolicy.canOpenExternal(url, true), "Block unsafe external link: " + url);
        check("image/png".equals(AppPolicy.imageMime("data:image/png;base64,aA==")), "Accept PNG image");
        check(AppPolicy.imageMime("data:image/svg+xml;base64,aA==") == null, "Reject executable SVG");
        check(AppPolicy.imageMime("data:text/html;base64,aA==") == null, "Reject arbitrary data files");
        check(AppPolicy.imageMime("data:image/png;base64," + new String(new char[3 * 1024 * 1024])) == null,
            "Bound in-memory image downloads");
        System.out.println("Android URL and download policy: " + assertions + " checks passed.");
    }
}
