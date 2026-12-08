package me.mhsb.geo;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.view.View;
import java.text.SimpleDateFormat;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;

/** Places each study day on a calendar axis, including gaps between reviews. */
// The stats screen builds this view in code with its days; no layout file inflates it.
@SuppressLint("ViewConstructor")
final class DailyReviewsView extends View {
    private final long[] dates;
    private final int[] totals, introduced;
    private int peak = 1;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float dp;
    private final String first, last;

    DailyReviewsView(Context context, JSONArray days) {
        super(context);
        dp = getResources().getDisplayMetrics().density;
        dates = new long[days.length()];
        totals = new int[dates.length];
        introduced = new int[dates.length];
        SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd",Locale.US);
        iso.setTimeZone(TimeZone.getTimeZone("UTC"));
        for (int i=0; i<dates.length; i++) {
            JSONObject day = days.optJSONObject(i);
            try { dates[i] = iso.parse(day.optString("id")).getTime() / 86400000L; }
            catch (java.text.ParseException invalid) { dates[i] = i==0 ? 0 : dates[i-1]+1; }
            totals[i] = day.optInt("reviews");
            introduced[i] = day.optInt("introduced");
            peak = Math.max(peak,totals[i]);
        }
        first = days.optJSONObject(0).optString("id");
        last = days.optJSONObject(dates.length-1).optString("id");
        setContentDescription("Daily reviews from " + first + " to " + last + ". Peak " + peak +
            ". Open Reviews by day for exact counts.");
    }

    @Override protected void onDraw(Canvas canvas) {
        float left=32*dp, right=getWidth()-4*dp, top=18*dp, bottom=getHeight()-26*dp;
        if (right<=left || bottom<=top) return;
        paint.setTextSize(11*dp);
        paint.setColor(0xff726a5e);
        canvas.drawText(Integer.toString(peak),0,top+4*dp,paint);
        canvas.drawText("0",0,bottom,paint);
        canvas.drawText(first,left,getHeight()-5*dp,paint);
        if (!first.equals(last)) canvas.drawText(last,right-paint.measureText(last),getHeight()-5*dp,paint);
        paint.setColor(0xffe5e1db);
        canvas.drawLine(left,top,right,top,paint);
        canvas.drawLine(left,bottom,right,bottom,paint);
        float step=(right-left)/(dates[dates.length-1]-dates[0]+1);
        float width=Math.max(1,Math.min(step*.78f,22*dp));
        for (int i=0;i<dates.length;i++) {
            float x=left+(dates[i]-dates[0]+.5f)*step;
            float y=bottom-(bottom-top)*totals[i]/peak;
            paint.setColor(0xffb9d3df);
            canvas.drawRect(x-width/2,y,x+width/2,bottom,paint);
            paint.setColor(0xff0b4f6c);
            canvas.drawRect(x-width/2,bottom-(bottom-top)*introduced[i]/peak,x+width/2,bottom,paint);
        }
    }
}
