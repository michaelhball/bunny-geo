package me.mhsb.geo;

import java.io.Closeable;
import org.json.JSONException;
import org.json.JSONObject;

/** A study collection on this phone that answers the study engine's routes. */
public interface Journal extends Closeable {
    JSONObject request(String route, String method, JSONObject body) throws JSONException;
    @Override void close();
}
