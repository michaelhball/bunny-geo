package me.mhsb.geo;

import android.os.SystemClock;
import android.view.MotionEvent;
import org.json.JSONArray;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=35,manifest=Config.NONE,qualifiers="mdpi")
public class AtlasPinTest {
    private AtlasView map;
    private JSONArray pins;
    private int moved = -1;
    private long down;

    @Before public void setup() throws Exception {
        map = new AtlasView(RuntimeEnvironment.getApplication());
        map.layout(0,0,720,360);
        pins = new JSONArray("[[-45,10],[0,10]]");
        map.setPins(pins);
        map.onMovePin = (i,x,y) -> {
            moved = i;
            try { pins.put(i, new JSONArray().put(x).put(y)); }
            catch (org.json.JSONException e) { throw new AssertionError(e); }
        };
        down = SystemClock.uptimeMillis();
    }
    private void touch(int action, int elapsed, float x, float y) {
        MotionEvent e = MotionEvent.obtain(down,down+elapsed,action,x,y,0);
        try { map.onTouchEvent(e); } finally { e.recycle(); }
    }
    @Test public void draggingVertexKeepsFingerOffsetAndCamera() throws Exception {
        double[] before = map.viewport();
        touch(MotionEvent.ACTION_DOWN,0,370,180);
        touch(MotionEvent.ACTION_MOVE,40,405,188);
        touch(MotionEvent.ACTION_UP,80,430,200);
        assertEquals(1,moved);
        assertEquals(2,pins.length());
        assertEquals(-45,pins.getJSONArray(0).getDouble(0),0);
        assertEquals(30,pins.getJSONArray(1).getDouble(0),.001);
        assertEquals(0,pins.getJSONArray(1).getDouble(1),.001);
        assertArrayEquals(before,map.viewport(),.001);
    }
    @Test public void draggingAwayFromPinPans() {
        double[] before = map.viewport();
        touch(MotionEvent.ACTION_DOWN,0,140,110);
        touch(MotionEvent.ACTION_MOVE,45,210,120);
        touch(MotionEvent.ACTION_UP,90,222,127);
        assertEquals(-1,moved);
        assertNotEquals(before[0],map.viewport()[0],.001);
    }
    @Test public void draggingAcrossAntimeridianKeepsLongitudeWrapped() throws Exception {
        map.frame(null,null);
        map.centerOn(new JSONArray("[179,10]"));
        pins = new JSONArray("[[-179,10]]");
        map.setPins(pins);
        touch(MotionEvent.ACTION_DOWN,0,364,180);
        touch(MotionEvent.ACTION_MOVE,40,340,180);
        touch(MotionEvent.ACTION_UP,60,328,180);
        assertEquals(0,moved);
        assertEquals(163,pins.getJSONArray(0).getDouble(0),.001);
    }
}
