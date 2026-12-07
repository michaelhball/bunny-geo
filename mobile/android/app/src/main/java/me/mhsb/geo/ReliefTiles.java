package me.mhsb.geo;

import android.content.res.AssetManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.RectF;
import android.os.SystemClock;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashSet;
import java.util.Set;

/** Local EPSG:4326 tiles shared with the web atlas. Decode off the gesture thread. */
final class ReliefTiles {
    private final AssetManager assets;
    private final TerrainTable.TileSet worldTiles, regionalTiles;
    private final AtlasView map;
    private final Background loader = new Background("relief tiles");
    private final Set<String> pending = new HashSet<>(), absent = new HashSet<>();
    private final MapTileCache overview = new MapTileCache(1024 * 1024);
    private final MapTileCache world = new MapTileCache(12 * 1024 * 1024);
    private final MapTileCache regional = new MapTileCache(4 * 1024 * 1024);
    private volatile int worldLevel = -1, regionalLevel = -1;
    private boolean closed;

    ReliefTiles(AtlasView map) {
        this.map = map;
        assets = map.getContext().getAssets();
        TerrainTable table = TerrainTable.of(assets);
        worldTiles = table.world;
        regionalTiles = table.regional;
    }
    void close() {
        closed = true;
        loader.shutdownNow();
        overview.clear();
        world.clear();
        regional.clear();
    }

    private void drawBand(Canvas canvas, RectF visible, int z, boolean nz) {
        MapTileCache cache = nz ? regional : z == 0 ? overview : world;
        int rows = 1 << z;
        float side = 180f / rows;
        // The atlas numbers levels by columns; terrain assets number them by rows.
        cache.begin(z+1, 0, SystemClock.uptimeMillis());
        int x0 = Math.max(0,(int)Math.floor((visible.left+180)/side));
        int x1 = Math.min(rows*2-1,(int)Math.floor((visible.right+180)/side));
        int y0 = Math.max(0,(int)Math.floor((visible.top+90)/side));
        int y1 = Math.min(rows-1,(int)Math.floor((visible.bottom+90)/side));
        for (int x=x0; x<=x1; x++) for (int y=y0; y<=y1; y++) {
            float left = x*side-180, top = y*side-90;
            if (nz && !regionalTiles.overlaps(left,top,side)) continue;
            MapTileCache.Tile tile = new MapTileCache.Tile(z+1,0,x,y);
            if (cache.draw(canvas,tile)) continue;
            String key = "terrain/"+(nz?regionalTiles:worldTiles).folder()+"/"+z+"/"+x+"/"+y+".webp";
            if (!closed && !absent.contains(key) && pending.add(key)) loader.execute(() -> load(key,tile,cache,nz,z));
        }
        if (cache.animating()) map.postInvalidateOnAnimation();
    }

    private void load(String key, MapTileCache.Tile tile, MapTileCache cache, boolean nz, int z) {
        if (z != 0 && z != (nz ? regionalLevel : worldLevel)) {
            map.post(() -> {
                pending.remove(key);
                if (!closed && z == (nz ? regionalLevel : worldLevel)) map.postInvalidateOnAnimation();
            });
            return;
        }
        Bitmap image = null;
        try (InputStream in = assets.open(key)) {
            image = BitmapFactory.decodeStream(in);
            if (image != null) image.prepareToDraw();
        } catch (IOException ignored) { /* Regional coverage ends at the coast. */ }
        Bitmap decoded = image;
        map.post(() -> {
            if (closed) return;
            pending.remove(key);
            if (decoded == null) absent.add(key);
            else { cache.put(tile,decoded,0); map.postInvalidateOnAnimation(); }
        });
    }

    void draw(Canvas canvas, RectF bounds, float pixelsPerDegree) {
        int level = (int)Math.round(Math.log(pixelsPerDegree*180/256)/Math.log(2));
        worldLevel = Math.min(worldTiles.maxZoom(),Math.max(worldTiles.minZoom(),level));
        regionalLevel = level>=regionalTiles.minZoom() ? Math.min(regionalTiles.maxZoom(),level) : -1;
        drawBand(canvas,bounds,0,false);
        if (worldLevel > 0) drawBand(canvas,bounds,worldLevel,false);
        if (regionalLevel>=0) drawBand(canvas,bounds,regionalLevel,true);
    }
}
