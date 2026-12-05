package me.mhsb.geo;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.os.SystemClock;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=35,manifest=Config.NONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class MapTileCacheTest {
    private final MapTileCache cache = new MapTileCache(1024 * 1024);
    private final Bitmap screen = Bitmap.createBitmap(360,180,Bitmap.Config.ARGB_8888);
    private final Canvas canvas = new Canvas(screen);
    private final MapTileCache.Tile west = new MapTileCache.Tile(1,1,0,0);
    private final MapTileCache.Tile northWest = new MapTileCache.Tile(2,2,0,0);

    public MapTileCacheTest() { canvas.translate(180,90); }
    private Bitmap solid(int colour) {
        Bitmap image = Bitmap.createBitmap(8,8,Bitmap.Config.ARGB_8888);
        image.eraseColor(colour);
        return image;
    }

    @Test public void zoomInClipsTheOldTileAndFadesToNewDetail() {
        long now = SystemClock.uptimeMillis();
        cache.begin(1,1,now);
        cache.put(west,solid(Color.RED),1);
        cache.begin(2,2,now+200);
        assertFalse(cache.draw(canvas,northWest));
        assertEquals(Color.RED,screen.getPixel(45,45));
        assertEquals(Color.TRANSPARENT,screen.getPixel(120,45));

        cache.put(northWest,solid(Color.BLUE),1);
        cache.begin(2,2,now+250);
        assertTrue(cache.draw(canvas,northWest));
        int blend = screen.getPixel(45,45);
        assertTrue(Color.red(blend)>0 && Color.blue(blend)>0 && Color.alpha(blend)==255);
        assertTrue(cache.animating());
        cache.begin(2,2,now+400);
        cache.draw(canvas,northWest);
        assertEquals(Color.BLUE,screen.getPixel(45,45));
        assertFalse(cache.animating());
    }

    @Test public void zoomOutUsesAvailableChildrenAndCanReverseIntoAWarmLayer() {
        long now = SystemClock.uptimeMillis();
        cache.begin(2,2,now);
        cache.put(northWest,solid(Color.RED),0);
        cache.put(new MapTileCache.Tile(2,2,1,0),solid(Color.GREEN),0);
        cache.begin(1,1,now+200);
        assertFalse(cache.draw(canvas,west));
        assertEquals(Color.RED,screen.getPixel(45,45));
        assertEquals(Color.GREEN,screen.getPixel(125,45));
        assertEquals(Color.TRANSPARENT,screen.getPixel(250,45));
        cache.put(west,solid(Color.BLUE),0);
        cache.begin(1,1,now+350);
        cache.draw(canvas,west);
        cache.begin(2,2,now+360);
        assertTrue(cache.draw(canvas,northWest));
        assertEquals(Color.BLUE,screen.getPixel(45,45));
        cache.begin(2,2,now+500);
        cache.draw(canvas,northWest);
        assertEquals(Color.RED,screen.getPixel(45,45));
    }

    @Test public void changingDetailAtTheSameScalePreservesCoastsUntilReady() {
        long now = SystemClock.uptimeMillis();
        cache.begin(1,1,now);
        cache.put(west,solid(Color.GREEN),0);
        cache.begin(1,2,now+150);
        assertFalse(cache.draw(canvas,new MapTileCache.Tile(1,2,0,0)));
        assertEquals(Color.GREEN,screen.getPixel(90,90));
        cache.clear();
        screen.eraseColor(Color.TRANSPARENT);
        assertFalse(cache.draw(canvas,west));
        assertEquals(Color.TRANSPARENT,screen.getPixel(90,90));
    }
}
