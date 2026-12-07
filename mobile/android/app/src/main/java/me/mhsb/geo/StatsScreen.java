package me.mhsb.geo;

import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.widget.*;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.*;
import org.json.*;

final class StatsScreen {
    private final StudyActivity app;
    private JSONObject report;
    private LinearLayout details;
    private int days;
    private String today;
    static final int EXPORT=241;
    StatsScreen(StudyActivity app) { this.app=app; }

    void open() {
        app.retry("Stats",this::open);
        app.request("stats","GET",null,stats->{
            today=stats.optString("studyDay");
            load(stats);
        });
    }
    private void load(JSONObject stats) {
        String query="";
        if(days>0) {
            SimpleDateFormat format=new SimpleDateFormat("yyyy-MM-dd",Locale.US);
            format.setTimeZone(TimeZone.getTimeZone("UTC"));
            Calendar date=Calendar.getInstance(format.getTimeZone());
            try {date.setTime(format.parse(today));} catch(java.text.ParseException e) {app.message("Invalid study day");return;}
            date.add(Calendar.DATE,1-days);
            query="?from="+format.format(date.getTime())+"&to="+today;
        }
        app.request("analytics"+query,"GET",null,result->{report=result;render(stats);});
    }
    private static String percent(JSONObject r,String key) {return r.isNull(key)?"—":Math.round(r.optDouble(key))+"%";}
    private static String time(JSONObject r,String key) {return r.isNull(key)?"—":String.format(Locale.ENGLISH,"%.1f s",r.optDouble(key)/1000);}
    private void action(String s,Runnable fn) {app.menuRow(details,s,"",fn);}
    private void render(JSONObject stats) {
        app.resetPanel();
        app.panel.addView(app.label("stats",24,true));
        JSONObject pool = stats.optJSONObject("studyPool");
        if (pool != null && pool.has("unseen")) {
            int cards = pool.optInt("cards");
            app.panel.addView(app.label(String.format(Locale.getDefault(), "%,d unseen of %,d selected %s",
                pool.optInt("unseen"), cards, cards == 1 ? "card" : "cards"), 16, true));
            JSONArray groups = pool.optJSONArray("byKind");
            if (groups != null && groups.length() > 0) {
                app.menuRow(app.panel, "By place type", "", () -> showSelectedKinds(groups));
            }
        }
        String[] ranges={"All time","Last 7 days","Last 30 days","Last 90 days"};
        int[] periods={0,7,30,90};
        app.button(app.panel,days==0?ranges[0]:"Last "+days+" days",()->new AlertDialog.Builder(app)
            .setTitle("Report period").setItems(ranges,(d,i)->{days=periods[i];load(stats);}).show());
        JSONObject s=report.optJSONObject("summary");
        LinearLayout first = app.row(), second = app.row();
        app.panel.addView(first); app.panel.addView(second);
        metric(first,"Total reviews",Integer.toString(s.optInt("reviews")));
        metric(first,"First-try recall",percent(s,"firstAccuracy"));
        metric(second,"Rated recall",percent(s,"ratedRecall"));
        metric(second,"Median answer time",time(s,"medianResponseMs"));
        app.panel.addView(app.label(stats.optInt("learned")+" review cards · "+stats.optInt("learning")+" learning cards",14,false));
        JSONArray daily = report.optJSONArray("daily");
        if (daily != null && daily.length() > 0) {
            LinearLayout chart = app.group("Reviews by day");
            chart.addView(new DailyReviewsView(app,daily),-1,app.dp(160));
            chart.addView(app.label("Dark green · new cards     Light green · repeats",14,false));
        }
        details = app.group("Review details");
        action("Reviews by day",()->rows("Reviews by day","daily"));
        action("Recall after an interval",()->rows("Recall after an interval","intervals"));
        String[] patterns={"Question direction","Place type","Part of the world","Learning stage","Tag"};
        String[] groups={"byMode","byKind","byRegion","byStage","byTag"};
        action("Patterns",()->new AlertDialog.Builder(app).setTitle("Group reviews by")
            .setItems(patterns,(d,i)->rows(patterns[i],groups[i])).show());
        action("Reviewed cards",this::cards);
        action("Wrong names entered",()->rows("Wrong names entered","confusions"));
        action("Export statistics",()->{
            Intent intent=new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("application/json")
                .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE,"bunny-geo-statistics.json");
            app.startActivityForResult(intent,EXPORT);
        });
    }

    private void showSelectedKinds(JSONArray groups) {
        List<String> rows = new ArrayList<>();
        for (int i = 0; i < groups.length(); i++) {
            JSONObject group = groups.optJSONObject(i);
            rows.add(String.format(Locale.getDefault(), "%s\n%,d unseen of %,d selected",
                Labels.of(app).kindMany(group.optString("kind")), group.optInt("unseen"), group.optInt("cards")));
        }
        new AlertDialog.Builder(app).setTitle("By place type").setItems(rows.toArray(new String[0]), null)
            .setPositiveButton("Close", null).show();
    }

    private void metric(LinearLayout row, String title, String value) {
        LinearLayout tile = new LinearLayout(app);
        tile.setOrientation(LinearLayout.VERTICAL);
        tile.setBackground(app.surface(StudyActivity.PAPER,StudyActivity.LINE,8));
        tile.setPadding(app.dp(12),app.dp(8),app.dp(12),app.dp(8));
        tile.addView(app.label(title,13,false));
        tile.addView(app.label(value,24,true));
        LinearLayout.LayoutParams cell = new LinearLayout.LayoutParams(0,-2,1);
        cell.setMargins(0,app.dp(8),row.getChildCount()==0?app.dp(8):0,0);
        row.addView(tile,cell);
    }

    void export(Uri uri) {
        if(report==null || uri==null) return;
        JSONObject exported=report;
        app.work(()->{
            try(OutputStream out=app.getContentResolver().openOutputStream(uri,"wt")) {
                if(out==null) throw new java.io.IOException("Could not open the selected file.");
                out.write(exported.toString(2).getBytes(StandardCharsets.UTF_8));
            }
        },()->app.message("Statistics exported."));
    }

    private void rows(String title,String key) {
        JSONArray array=report.optJSONArray(key);
        Labels names=Labels.of(app);
        List<String> labels=new ArrayList<>();
        for(int i=0;i<array.length();i++) {
            JSONObject r=array.optJSONObject(key.equals("daily")?array.length()-1-i:i);
            String id=r.optString("id");
            String heading=key.equals("byMode")?names.mode(id):key.equals("byKind")?names.kindMany(id):r.optString("label",id);
            if(key.equals("confusions")) labels.add(r.optString("name")+" → "+r.optString("answer")+" · "+r.optInt("count"));
            else if(key.equals("daily")) labels.add(heading+" · "+r.optInt("reviews")+" reviews\n"+
                r.optInt("introduced")+" new · "+(r.optInt("reviews")-r.optInt("introduced"))+" repeats");
            else labels.add(heading+" · "+r.optInt("reviews")+" reviews\nFirst try "+percent(r,"firstAccuracy")+
                " · Rated "+percent(r,"ratedRecall")+" · "+time(r,"medianResponseMs"));
        }
        AlertDialog.Builder dialog=new AlertDialog.Builder(app).setTitle(title).setNegativeButton("Close",null);
        if(labels.isEmpty()) dialog.setMessage("No entries in this period.");
        else dialog.setItems(labels.toArray(new String[0]),null);
        dialog.show();
    }
    private void cards() {
        JSONArray cards=report.optJSONArray("cards");
        Labels labels=Labels.of(app);
        List<String> names=new ArrayList<>();
        Map<String,JSONObject> byName=new HashMap<>();
        for(int i=0;i<cards.length();i++) {
            JSONObject r=cards.optJSONObject(i);
            String name=r.optString("name")+" · "+labels.mode(r.optString("mode"))+"\n"+r.optInt("reviews")+" reviews · "+percent(r,"firstAccuracy")+" first try";
            names.add(name);byName.put(name,r);
        }
        LinearLayout layout=new LinearLayout(app); layout.setOrientation(LinearLayout.VERTICAL);
        EditText search=new EditText(app); search.setSingleLine(); search.setHint("Filter reviewed cards");
        ListView list=new ListView(app);
        ArrayAdapter<String> adapter=new ArrayAdapter<>(app,android.R.layout.simple_list_item_1,names);
        list.setAdapter(adapter);layout.addView(search);layout.addView(list);
        search.addTextChangedListener(new android.text.TextWatcher(){
            public void beforeTextChanged(CharSequence s,int start,int count,int after){}
            public void onTextChanged(CharSequence s,int start,int before,int count){adapter.getFilter().filter(s);}
            public void afterTextChanged(android.text.Editable s){}
        });
        AlertDialog dialog=new AlertDialog.Builder(app).setTitle("Reviewed cards").setView(layout).setNegativeButton("Close",null).create();
        list.setOnItemClickListener((l,v,pos,id)->{
            dialog.dismiss();
            JSONObject r=byName.get(adapter.getItem(pos));
            app.request("analytics?cardId="+Uri.encode(r.optString("id")),"GET",null,data->history(r,data.optJSONArray("history")));
        });
        dialog.show();
    }
    private void history(JSONObject card,JSONArray records) {
        List<String> lines=new ArrayList<>();
        Labels labels=Labels.of(app);
        for(int i=records.length()-1;i>=0;i--) {
            JSONObject r=records.optJSONObject(i), answer=r.optJSONObject("answer"), first=r.optJSONObject("first");
            String what=answer==null?"":answer.optBoolean("reveal")?"Revealed":
                answer.optString("text",answer.optString("point",answer.optString("path","")));
            String outcome=first==null?"":first.optBoolean("revealed")?"Revealed":first.isNull("correct")?"Self-graded":first.optBoolean("correct")?"Correct":"Incorrect";
            lines.add(r.optString("at")+" · "+labels.rating(r.optInt("rating"))+"\n"+what+" · "+outcome+" · "+time(r,"responseMs"));
        }
        new AlertDialog.Builder(app).setTitle(card.optString("name")+" · "+labels.mode(card.optString("mode")))
            .setItems(lines.toArray(new String[0]),null).setNegativeButton("Close",null).show();
    }
}
