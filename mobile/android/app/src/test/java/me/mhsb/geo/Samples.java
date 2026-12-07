package me.mhsb.geo;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import okhttp3.mockwebserver.MockResponse;
import org.json.JSONException;
import org.json.JSONObject;

/** Server replies from tests/samples, which the server's own tests produce with the real server code. */
final class Samples {
    private Samples() {}

    static JSONObject read(String name) throws IOException, JSONException {
        try (InputStream in = Samples.class.getClassLoader().getResourceAsStream(name + ".json")) {
            if (in == null) throw new IOException("Missing sample " + name);
            return new JSONObject(new String(in.readAllBytes(), StandardCharsets.UTF_8));
        }
    }

    /** The sample's reply, with its status and body, from the account the request named. */
    static MockResponse reply(String name, String account) {
        try {
            JSONObject reply = read(name).getJSONObject("reply");
            return new MockResponse().setResponseCode(reply.getInt("status"))
                .setHeader("X-Bunny-Geo-Account", account).setBody(reply.getJSONObject("body").toString());
        } catch (IOException | JSONException e) {
            throw new AssertionError(e);
        }
    }
}
