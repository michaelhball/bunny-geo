package me.mhsb.geo;

import java.net.HttpURLConnection;
import java.util.Arrays;

/**
 * Lets the JDK's HttpURLConnection, which the unit tests run on, send PATCH requests, as
 * Android's HttpURLConnection does. The JDK keeps its allowed methods in a private array and
 * refuses PATCH. The tests never send TRACE, so PATCH takes TRACE's place in that array.
 * Reading the array needs the test JVM to open java.net (see build.gradle).
 */
final class JdkPatch {
    private JdkPatch() {}

    static synchronized void allow() {
        try {
            var field = HttpURLConnection.class.getDeclaredField("methods");
            field.setAccessible(true);
            String[] methods = (String[]) field.get(null);
            if (Arrays.asList(methods).contains("PATCH")) return;
            for (int i = 0; i < methods.length; i++) if (methods[i].equals("TRACE")) methods[i] = "PATCH";
        } catch (ReflectiveOperationException e) {
            throw new AssertionError(e);
        }
    }
}
