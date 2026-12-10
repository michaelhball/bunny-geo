package me.mhsb.geo;

import android.os.SystemClock;
import android.view.MotionEvent;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

// The map is 720 by 360 pixels at one pixel per dp, two pixels per degree, centred on 0°, 10°N.
@RunWith(RobolectricTestRunner.class)
@Config(sdk=35,manifest=Config.NONE,qualifiers="mdpi")
public class AtlasDrawTest {
    private AtlasView map;
    private final List<JSONArray> strokes = new ArrayList<>();
    private long down;

    @Before public void setup() {
        map = new AtlasView(RuntimeEnvironment.getApplication());
        map.layout(0,0,720,360);
        map.onStroke = strokes::add;
        down = SystemClock.uptimeMillis();
    }
    private void touch(int action, int elapsed, float... xy) {
        int count = xy.length / 2;
        MotionEvent.PointerProperties[] properties = new MotionEvent.PointerProperties[count];
        MotionEvent.PointerCoords[] coords = new MotionEvent.PointerCoords[count];
        for (int i = 0; i < count; i++) {
            properties[i] = new MotionEvent.PointerProperties();
            properties[i].id = i;
            properties[i].toolType = MotionEvent.TOOL_TYPE_FINGER;
            coords[i] = new MotionEvent.PointerCoords();
            coords[i].x = xy[2 * i];
            coords[i].y = xy[2 * i + 1];
            coords[i].pressure = 1;
            coords[i].size = 1;
        }
        MotionEvent e = MotionEvent.obtain(down,down+elapsed,action,count,properties,coords,0,0,1,1,0,0,0,0);
        try { map.onTouchEvent(e); } finally { e.recycle(); }
    }
    @Test public void oneFingerDrawsAStrokeWithoutMovingTheMap() throws Exception {
        double[] before = map.viewport();
        touch(MotionEvent.ACTION_DOWN,0,300,180);
        touch(MotionEvent.ACTION_MOVE,20,350,180);
        touch(MotionEvent.ACTION_MOVE,40,400,180);
        touch(MotionEvent.ACTION_MOVE,60,500,190);
        touch(MotionEvent.ACTION_UP,80,500,190);
        assertEquals(1,strokes.size());
        // The point at 5°E lies on the straight line from -30° to 20° and is left out.
        assertEquals("[[-30,10],[20,10],[70,5]]",strokes.get(0).toString());
        assertArrayEquals(before,map.viewport(),.001);
    }
    @Test public void twoFingersMoveTheMapAndDrawNothing() {
        double[] before = map.viewport();
        touch(MotionEvent.ACTION_DOWN,0,300,180);
        touch(MotionEvent.ACTION_POINTER_DOWN | (1 << MotionEvent.ACTION_POINTER_INDEX_SHIFT),10,300,180,400,180);
        touch(MotionEvent.ACTION_MOVE,30,320,180,420,180);
        touch(MotionEvent.ACTION_MOVE,50,340,180,440,180);
        touch(MotionEvent.ACTION_POINTER_UP | (1 << MotionEvent.ACTION_POINTER_INDEX_SHIFT),60,340,180,440,180);
        touch(MotionEvent.ACTION_UP,70,340,180);
        assertTrue(strokes.isEmpty());
        assertEquals(before[0] - 20,map.viewport()[0],.001);
    }
    @Test public void aTapDrawsNothing() {
        touch(MotionEvent.ACTION_DOWN,0,300,180);
        touch(MotionEvent.ACTION_MOVE,20,302,181);
        touch(MotionEvent.ACTION_UP,40,302,181);
        assertTrue(strokes.isEmpty());
    }
    @Test public void simplifyingKeepsTheEndsAndTheBends() {
        float[] kept = AtlasView.simplify(new float[] {0,0, 1,0.01f, 2,0, 3,2, 4,4}, .1f);
        assertArrayEquals(new float[] {0,0, 2,0, 4,4},kept,0);
    }
}
