package me.mhsb.geo;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RectF;
import android.os.SystemClock;
import android.util.LruCache;
import java.util.ArrayList;
import java.util.Comparator;

/** Keeps the previous map detail beneath a tile until its replacement is opaque. */
final class MapTileCache {
    record Tile(int level, int band, int x, int y) {
        float span() { return 360f / (1 << level); }
        void bounds(RectF out) {
            float side = span();
            out.set(x * side - 180, y * side - 90, (x + 1) * side - 180, (y + 1) * side - 90);
        }
    }

    private static final long FADE_MS = 100;
    private static final class Image {
        final Tile tile;
        final Bitmap bitmap;
        final RectF area = new RectF();
        final Rect source;
        final long ready;
        Image(Tile tile, Bitmap bitmap, int padding, long ready) {
            this.tile = tile;
            this.bitmap = bitmap;
            this.ready = ready;
            tile.bounds(area);
            source = new Rect(padding,padding,bitmap.getWidth()-padding,bitmap.getHeight()-padding);
        }
    }

    private final Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG);
    private final RectF area = new RectF();
    private final ArrayList<Image> backdrop = new ArrayList<>();
    private final LruCache<Tile,Image> images;
    private int level = -1, band = -1;
    private long frameTime, changedAt;
    private boolean animating;

    MapTileCache(int bytes) {
        images = new LruCache<>(bytes) {
            @Override protected int sizeOf(Tile key, Image image) { return image.bitmap.getByteCount(); }
            @Override protected void entryRemoved(boolean evicted, Tile key, Image old, Image replacement) {
                backdrop.remove(old);
            }
        };
    }

    void begin(int nextLevel, int nextBand, long now) {
        frameTime = now;
        animating = false;
        if (nextLevel == level && nextBand == band) return;
        int previousLevel = level, previousBand = band;
        changedAt = now;
        level = nextLevel;
        band = nextBand;
        backdrop.clear();
        for (Image image : images.snapshot().values())
            if (image.tile.level != level || image.tile.band != band) backdrop.add(image);
        // Composite the layer the user was just looking at last, over any older coverage.
        backdrop.sort(Comparator.comparingInt((Image i) ->
            i.tile.level == previousLevel && i.tile.band == previousBand ? 1 : 0)
            .thenComparingInt(i -> i.tile.level));
    }

    void put(Tile tile, Bitmap bitmap, int padding) {
        Image image = new Image(tile,bitmap,padding,SystemClock.uptimeMillis());
        images.put(tile,image);
        if (tile.level != level || tile.band != band) backdrop.add(0,image);
    }

    boolean draw(Canvas canvas, Tile tile) {
        Image current = images.get(tile);
        long age = current == null ? 0 : Math.max(0, frameTime - Math.max(current.ready,changedAt));
        if (current == null || age < FADE_MS) {
            tile.bounds(area);
            drawBackdrop(canvas,area);
        }
        if (current == null) return false;
        if (age < FADE_MS) {
            paint.setAlpha((int)(255 * age / FADE_MS));
            animating = true;
        }
        canvas.drawBitmap(current.bitmap,current.source,current.area,paint);
        paint.setAlpha(255);
        return true;
    }

    private void drawBackdrop(Canvas canvas, RectF cell) {
        if (backdrop.isEmpty()) return;
        int first = backdrop.size() - 1;
        while (first > 0 && !backdrop.get(first).area.contains(cell)) first--;
        int saved = -1;
        for (int i = first; i < backdrop.size(); i++) {
            Image image = backdrop.get(i);
            if (!RectF.intersects(cell,image.area)) continue;
            if (saved == -1) {
                saved = canvas.save();
                canvas.clipRect(cell);
            }
            canvas.drawBitmap(image.bitmap,image.source,image.area,paint);
        }
        if (saved != -1) canvas.restoreToCount(saved);
    }

    boolean animating() { return animating; }
    void clear() { images.evictAll(); backdrop.clear(); }
}
