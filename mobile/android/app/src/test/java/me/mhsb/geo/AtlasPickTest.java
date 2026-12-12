package me.mhsb.geo;

import java.util.Arrays;
import java.util.Collections;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

// A large square holds a small one, as one desert lies inside another. Taps are in degrees east
// and north, as the map reports them.
@RunWith(RobolectricTestRunner.class)
@Config(sdk=35,manifest=Config.NONE,qualifiers="mdpi")
public class AtlasPickTest {
    private AtlasView map;

    private static JSONObject square(String id, double west, double south, double size) throws Exception {
        JSONArray ring = new JSONArray()
            .put(new JSONArray().put(west).put(south)).put(new JSONArray().put(west + size).put(south))
            .put(new JSONArray().put(west + size).put(south + size)).put(new JSONArray().put(west).put(south + size))
            .put(new JSONArray().put(west).put(south));
        JSONObject geometry = new JSONObject().put("type", "Polygon").put("coordinates", new JSONArray().put(ring));
        return new JSONObject().put("id", id).put("geometry", geometry);
    }

    @Before public void setup() throws Exception {
        map = new AtlasView(RuntimeEnvironment.getApplication());
        map.layout(0,0,720,360);
        map.setCountries(AtlasView.prepareCountries(new JSONArray().put(square("large",0,0,20)).put(square("small",5,5,5))));
    }

    @Test public void aTapListsEveryShapeUnderItSmallestFirst() {
        assertEquals(Arrays.asList("small","large"), map.pickAll(7,7));
        assertEquals(Collections.singletonList("large"), map.pickAll(18,18));
        assertEquals(Collections.emptyList(), map.pickAll(40,40));
    }

    @Test public void aTapListsNamedShapesThatTheNamingGameSkips() {
        map.gameProgress(Set.of("small"),"");
        assertEquals("large", map.pickCountry(7,7,false));
        assertEquals(Arrays.asList("small","large"), map.pickAll(7,7));
    }
}
