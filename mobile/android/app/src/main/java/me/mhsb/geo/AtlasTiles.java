package me.mhsb.geo;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.os.SystemClock;
import android.graphics.RectF;
import me.mhsb.geo.MapTileCache.Tile;
import android.view.View;
import java.util.ArrayList;
import java.util.List;
import java.util.Comparator;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Rasterize static geography off the UI thread. Pins and quiz overlays remain live vectors. */
final class AtlasTiles {
    private static final int SIZE = 256, LAND = 0xfffaf9f2, EDGE = 0xff82938a;
    private static final int MEMORY = 16 * 1024 * 1024;
    private final MapTileCache cache = new MapTileCache(MEMORY);
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final View view;
    private final List<AtlasView.Shape> atlas;
    private final float density;
    private final Paint filter = new Paint(Paint.FILTER_BITMAP_FLAG);
    private final RectF world = new RectF(-180, -90, 180, 90);
    private record Request(Tile tile, float distance) {}
    private final List<Request> missing = new ArrayList<>();
    private volatile long generation;
    private int currentLevel = -1, currentBand = -1;
    private Bitmap overview;
    private boolean loading, closed;

    AtlasTiles(View view, List<AtlasView.Shape> atlas, float density) {
        this.view = view;
        this.atlas = atlas;
        this.density = density;
        worker.execute(() -> {
            Bitmap low = render(-180, -90, 1024f / 360, 1024, 512, 0, 1);
            view.post(() -> {
                if (!closed) { overview = low; view.invalidate(); }
            });
        });
    }

    private Bitmap render(float west, float north, float scale, int width, int height, int pad, int band) {
        Bitmap image = Bitmap.createBitmap(width + 2 * pad, height + 2 * pad, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(image);
        canvas.drawColor(AtlasView.OCEAN);
        canvas.translate(pad, pad);
        canvas.scale(scale, scale);
        canvas.translate(-west, -north);
        float margin = (pad + density) / scale;
        RectF area = new RectF(west - margin, north - margin, west + width / scale + margin,
            north + height / scale + margin);
        Paint ink = new Paint(Paint.ANTI_ALIAS_FLAG);
        for (AtlasView.Shape shape : atlas) {
            if (shape.minZoom > band || !RectF.intersects(shape.bounds, area)) continue;
            int style = shape.style;
            if (style == 0 || style == 1 || style == 4) {
                ink.setStyle(Paint.Style.FILL);
                ink.setColor(style == 4 ? AtlasView.OCEAN : LAND);
                canvas.drawPath(shape.path, ink);
            }
            if (style != 1) {
                ink.setStyle(Paint.Style.STROKE);
                ink.setColor(style == 3 ? 0xffbbc4bd : EDGE);
                ink.setStrokeWidth((style == 3 ? .5f : .7f) * density / scale);
                canvas.drawPath(shape.path, ink);
            }
        }
        image.prepareToDraw();
        return image;
    }

    void draw(Canvas canvas, RectF visible, float scale, float zoom) {
        if (overview != null) canvas.drawBitmap(overview, null, world, filter);
        int level = Math.max(1, Math.round((float)(Math.log(scale * 360 / SIZE) / Math.log(2))));
        int band = Math.getExponent(zoom + .01f) + 1;
        if (level != currentLevel || band != currentBand) {
            currentLevel = level;
            currentBand = band;
            generation++;
        }
        cache.begin(level,band,SystemClock.uptimeMillis());
        int columns = 1 << level;
        float span = 360f / columns;
        int left = Math.max(0, (int)Math.floor((visible.left + 180) / span));
        int right = Math.min(columns - 1, (int)Math.floor((visible.right + 180) / span));
        int top = Math.max(0, (int)Math.floor((visible.top + 90) / span));
        int bottom = Math.min(columns / 2 - 1, (int)Math.floor((visible.bottom + 90) / span));
        for (int y = top; y <= bottom; y++) {
            for (int x = left; x <= right; x++) {
                Tile tile = new Tile(level, band, x, y);
                if (!cache.draw(canvas,tile) && !loading) {
                    float dx = (x + .5f) * span - 180 - visible.centerX();
                    float dy = (y + .5f) * span - 90 - visible.centerY();
                    missing.add(new Request(tile, dx * dx + dy * dy));
                }
            }
        }
        if (cache.animating()) view.postInvalidateOnAnimation();
    }

    void finishFrame() {
        if (missing.isEmpty() || loading || closed) return;
        missing.sort(Comparator.comparingDouble(Request::distance));
        List<Tile> batch = new ArrayList<>(4);
        for (Request request : missing) {
            if (!batch.contains(request.tile())) batch.add(request.tile());
            if (batch.size() == 4) break;
        }
        missing.clear();
        loading = true;
        long requested = generation;
        worker.execute(() -> {
            for (Tile tile : batch) {
                if (requested != generation) break;
                float span = tile.span();
                Bitmap image = render(tile.x() * span - 180, tile.y() * span - 90,
                    SIZE / span,SIZE,SIZE,1,tile.band());
                view.post(() -> {
                    if (closed) return;
                    cache.put(tile,image,1);
                    view.postInvalidateOnAnimation();
                });
            }
            view.post(() -> {
                if (closed) return;
                loading = false;
                view.postInvalidateOnAnimation();
            });
        });
    }

    void close() {
        closed = true;
        generation++;
        worker.shutdownNow();
        cache.clear();
    }
}
