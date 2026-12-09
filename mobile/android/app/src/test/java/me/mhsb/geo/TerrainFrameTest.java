package me.mhsb.geo;

import java.io.FileInputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=35,manifest=Config.NONE)
public class TerrainFrameTest {
    /** The website checks the same examples in tests/terrain.test.mjs. */
    @Test public void framesTheTerrainAsTheRecordedExamples() throws Exception {
        TerrainTable table;
        try (FileInputStream in = new FileInputStream("../../../data/terrain.json")) {
            table = TerrainTable.read(in);
        }
        JSONArray examples = new JSONArray(new String(Files.readAllBytes(Paths.get("../../../tests/fixtures/terrain-frames.json")),
            StandardCharsets.UTF_8));
        for (int i = 0; i < examples.length(); i++) {
            JSONObject view = examples.getJSONObject(i).getJSONObject("view");
            JSONObject expected = examples.getJSONObject(i).getJSONObject("frame");
            TerrainTable.Frame frame = table.frame(view.getDouble("lat"), view.getDouble("width"));
            String at = view.toString();
            assertEquals(at, expected.getDouble("width"), frame.width(), 1e-12);
            assertEquals(at, expected.getDouble("depth"), frame.depth(), 1e-12);
            assertEquals(at, expected.getDouble("north"), frame.north(), 1e-12);
            assertEquals(at, expected.getDouble("length"), frame.length(), 1e-12);
            assertEquals(at, expected.getDouble("heightScale"), frame.heightScale(), 1e-15);
        }
    }
}
