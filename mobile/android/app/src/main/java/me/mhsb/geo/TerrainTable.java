package me.mhsb.geo;

import android.content.res.AssetManager;
import android.graphics.Color;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The relief tile sets and the 3D terrain colours. The build copies terrain.json from
 * data/terrain.json, which the website and the tile script read too.
 */
final class TerrainTable {
    /** A tile set: its asset folder, its extent in degrees and the zoom levels it has tiles for. */
    record TileSet(String folder, float west, float south, float east, float north, int minZoom, int maxZoom) {
        /** Whether a tile overlaps the set, with the tile's top measured in degrees south of the equator. */
        boolean overlaps(float left, float top, float side) {
            return left < east && left + side > west && top < -south && top + side > -north;
        }
    }

    final TileSet world, regional;
    private final double[] heights;
    private final int[] colours;
    private static TerrainTable shared;

    static synchronized TerrainTable of(AssetManager assets) {
        if (shared == null) {
            try (InputStream in = assets.open("terrain.json")) {
                shared = read(in);
            } catch (IOException | JSONException e) {
                throw new IllegalStateException("The app is missing its terrain table", e);
            }
        }
        return shared;
    }

    static TerrainTable read(InputStream in) throws IOException, JSONException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        for (int n; (n = in.read(buffer)) > 0;) bytes.write(buffer, 0, n);
        return new TerrainTable(new JSONObject(bytes.toString(StandardCharsets.UTF_8.name())));
    }

    private TerrainTable(JSONObject table) throws JSONException {
        JSONObject tiles = table.getJSONObject("tiles");
        world = tileSet(tiles, "world");
        regional = tileSet(tiles, "nz");
        JSONArray stops = table.getJSONArray("meshColours");
        heights = new double[stops.length()];
        colours = new int[stops.length()];
        for (int i = 0; i < stops.length(); i++) {
            heights[i] = stops.getJSONArray(i).getDouble(0);
            colours[i] = Color.parseColor(stops.getJSONArray(i).getString(1));
        }
    }

    private static TileSet tileSet(JSONObject tiles, String folder) throws JSONException {
        JSONObject set = tiles.getJSONObject(folder);
        JSONArray extent = set.getJSONArray("extent");
        return new TileSet(folder, (float) extent.getDouble(0), (float) extent.getDouble(1), (float) extent.getDouble(2),
            (float) extent.getDouble(3), set.getInt("minZoom"), set.getInt("maxZoom"));
    }

    /** The terrain colour at a height in metres, blended between the two stops around it, as on the website. */
    int meshColour(double height) {
        int band = 1;
        while (band < heights.length - 1 && height > heights[band]) band++;
        double low = heights[band - 1], high = heights[band];
        double t = Math.max(0, Math.min(1, (height - low) / (high - low)));
        int from = colours[band - 1], to = colours[band];
        return Color.rgb(blend(Color.red(from), Color.red(to), t), blend(Color.green(from), Color.green(to), t),
            blend(Color.blue(from), Color.blue(to), t));
    }

    private static int blend(int from, int to, double t) { return (int) Math.round(from + (to - from) * t); }
}
