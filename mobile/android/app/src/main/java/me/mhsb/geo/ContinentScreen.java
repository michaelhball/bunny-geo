package me.mhsb.geo;

import android.app.AlertDialog;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.RippleDrawable;
import android.content.res.ColorStateList;
import android.text.SpannableStringBuilder;
import android.text.style.ForegroundColorSpan;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.*;
import org.json.*;

final class ContinentScreen {
    private static final int TO_NAME = 0xff175c69, SELECTED = 0xff945d11, NAMED = 0xff58744d, PICKED_ROW = 0xfff7eddb;
    private final StudyActivity app;
    private final AtlasView map;
    private JSONArray regions, remaining;
    private JSONObject progress;
    private final Map<String,JSONObject> roster=new LinkedHashMap<>();
    // A finished round (complete, or with its answers shown) lets the player look up every name.
    private final Map<String,String> names=new HashMap<>();
    private final Map<String,TextView> rows=new HashMap<>();
    private Set<String> solved=new HashSet<>();
    private String region="americas", selected="", draft="";
    private EditText answer;
    private static final Map<String,int[]> FRAMES=new HashMap<>();
    static {
        FRAMES.put("americas",new int[]{-169,-56,-12,84});
        FRAMES.put("europe",new int[]{-25,34,55,72});
        FRAMES.put("africa",new int[]{-26,-36,64,38});
        FRAMES.put("asia",new int[]{25,-12,146,56});
        FRAMES.put("pacific",new int[]{110,-49,227,29});
    }

    ContinentScreen(StudyActivity app,AtlasView map) {this.app=app;this.map=map;}
    void open() {
        loadRegion();
    }
    private String route() {return "continent-game/"+region;}
    private boolean finished() {return progress.optBoolean("complete") || remaining!=null;}
    private void loadRegion() {
        app.retry("Countries by continent",this::loadRegion);
        map.clearGame();
        String requested = region;
        record Loaded(JSONObject response, List<AtlasView.Country> shapes) {}
        Loaded[] loaded = new Loaded[1];
        app.work(() -> {
            JSONObject response = app.readRound(requested);
            JSONArray countries = response.getJSONObject("game").getJSONArray("countries");
            loaded[0] = new Loaded(response, AtlasView.prepareCountries(countries));
        }, () -> {
            if (!app.showing("games")) return;
            JSONObject response = loaded[0].response();
            regions = response.optJSONArray("regions");
            region = response.optJSONObject("region").optString("id");
            JSONObject data = response.optJSONObject("game");
            JSONArray countries = data.optJSONArray("countries");
            map.setCountries(loaded[0].shapes());
            roster.clear();
            for(int i=0;i<countries.length();i++) {
                JSONObject p=countries.optJSONObject(i); roster.put(p.optString("id"),p);
            }
            selected=""; draft=""; remaining=null;
            int[] frame=FRAMES.get(region);
            if(frame!=null) map.fitGameRegion(frame);
            update(data);
        });
    }
    private void update(JSONObject data) {
        progress=data; solved=new HashSet<>();
        JSONArray entries=data.optJSONArray("solved");
        for(int i=0;i<entries.length();i++) solved.add(entries.optJSONObject(i).optString("id"));
        render();
    }
    private void choose(String id,boolean center) {
        if(id==null) return;
        if(finished()) {show(id,center);return;}
        if(solved.contains(id)) return;
        selected=id; draft="";
        if(center) map.centerOn(roster.get(id).optJSONArray("center"));
        render();
    }
    /** Selects a country in a finished round: on the map with its name, and in the list. */
    private void show(String id,boolean center) {
        String name=names.get(id);
        if(name==null) return;
        TextView before=rows.get(selected);
        if(before!=null) styleRow(before,false);
        selected=id;
        map.gameProgress(solved,id);
        JSONArray point=roster.get(id).optJSONArray("center");
        if(center) map.centerOn(point);
        map.showLabel(name,point.optDouble(0),point.optDouble(1));
        TextView row=rows.get(id);
        if(row!=null) {styleRow(row,true);row.post(()->app.showInPanel(row));}
    }
    private void regionMenu() {
        String[] titles=new String[regions.length()];
        for(int i=0;i<titles.length;i++) titles[i]=regions.optJSONObject(i).optString("name");
        new AlertDialog.Builder(app).setTitle("Region").setItems(titles,(d,i)->{
            region=regions.optJSONObject(i).optString("id");loadRegion();
        }).show();
    }
    private void render() {
        app.resetPanel(); app.message(""); answer=null; rows.clear(); names.clear();
        boolean complete=progress.optBoolean("complete"), finished=finished();
        JSONArray named=progress.optJSONArray("solved");
        if(finished) {
            for(JSONArray list:new JSONArray[]{named,remaining==null?new JSONArray():remaining})
                for(int i=0;i<list.length();i++) names.put(list.optJSONObject(i).optString("id"),list.optJSONObject(i).optString("name"));
            if(!names.containsKey(selected)) selected="";
        }
        map.gameProgress(solved,selected);
        map.clearLabel();
        map.onTap=(x,y)->{if(!app.isWorking()) choose(map.pickCountry(x,y,finished()),false);};
        String title=region;
        for(int i=0;i<regions.length();i++) {
            JSONObject r=regions.optJSONObject(i);
            if(region.equals(r.optString("id"))) title=r.optString("name");
        }
        LinearLayout header=app.row();
        LinearLayout round=app.column();
        header.addView(round,new LinearLayout.LayoutParams(0,-2,1));
        round.addView(app.label("Countries by continent",22,true));
        LinearLayout controls=app.row();
        controls.setBaselineAligned(false);
        controls.setPadding(0,app.dp(4),0,0);
        round.addView(controls);
        Button regionButton=app.button(controls,title+"  ▾",this::regionMenu);
        regionButton.setContentDescription("Region, "+title);
        app.button(controls,"Restart",()->new AlertDialog.Builder(app).setMessage("Restart this region and clear its named places?")
            .setNegativeButton("Cancel",null).setPositiveButton("Restart",(d,w)->app.request(route()+"/restart","POST",
                StudyActivity.obj("round",progress.optString("round")),r->{remaining=null;selected="";draft="";update(r);})).show());
        ((LinearLayout.LayoutParams)regionButton.getLayoutParams()).setMarginStart(0);
        ((LinearLayout.LayoutParams)controls.getChildAt(1).getLayoutParams()).setMarginStart(app.dp(8));
        TextView count=app.label(solved.size()+" of "+progress.optInt("total")+" named",16,true);
        count.setPadding(0,app.dp(8),0,app.dp(2));
        round.addView(count);
        header.addView(legend(complete,finished));
        app.panel.addView(header);
        if(complete) app.panel.addView(app.label("Region complete",20,true));
        else if(!finished) {
            if(selected.isEmpty()) app.panel.addView(app.label("Tap teal land or an island circle.",16,false));
            else {
                Labels labels=Labels.of(app);
                app.panel.addView(app.label(labels.namePrompt,18,true));
                answer=app.answerField(labels.namePlaceholder);answer.setText(draft);
                answer.setOnEditorActionListener((v,action,event)->{if(!app.isWorking()) submit();return true;});
                app.panel.addView(answer);app.primary(app.button(app.panel,"Check answer",this::submit));
            }
        } else app.panel.addView(app.label("Tap a country or a name to see where it is.",16,false));
        LinearLayout actions=app.row();
        actions.setBaselineAligned(false);
        if(!finished) app.button(actions,"Find a gap",()->{
            List<String> gaps=new ArrayList<>(roster.keySet());gaps.removeAll(solved);
            if(gaps.size()>1) gaps.remove(selected);
            if(!gaps.isEmpty()) choose(gaps.get(new Random().nextInt(gaps.size())),true);
        });
        if(!complete) app.button(actions,remaining==null?"Reveal remaining":"Hide answers",()->{
            if(remaining!=null){remaining=null;selected="";render();return;}
            app.request(route()+"/remaining","GET",null,r->{selected="";draft="";remaining=r.optJSONArray("remaining");update(r);});
        });
        for(int i=0;i<actions.getChildCount();i++) {
            LinearLayout.LayoutParams share=new LinearLayout.LayoutParams(0,-2,1);
            share.topMargin=app.dp(8);
            if(i>0) share.setMarginStart(app.dp(8));
            actions.getChildAt(i).setLayoutParams(share);
        }
        if(actions.getChildCount()>0) app.panel.addView(actions);
        if(remaining!=null && remaining.length()>0) placeList("Remaining places",remaining,true);
        if(named.length()>0) placeList("Named places",named,finished);
        if(!selected.isEmpty() && finished) show(selected,false);
    }
    private TextView legend(boolean complete,boolean finished) {
        SpannableStringBuilder key=new SpannableStringBuilder();
        if(!complete) swatch(key,TO_NAME,finished?"Not named":"To name");
        swatch(key,SELECTED,"Selected");
        if(!solved.isEmpty()) swatch(key,NAMED,"Named");
        TextView view=app.label("",13,false);
        view.setText(key);
        view.setGravity(Gravity.START);
        view.setLineSpacing(app.dp(2),1);
        view.setPadding(app.dp(12),app.dp(8),0,0);
        return view;
    }
    private static void swatch(SpannableStringBuilder key,int color,String name) {
        if(key.length()>0) key.append('\n');
        int start=key.length();
        key.append("●  ").append(name);
        key.setSpan(new ForegroundColorSpan(color),start,start+1,0);
    }
    private void placeList(String title,JSONArray places,boolean selectable) {
        SpannableStringBuilder heading=new SpannableStringBuilder(title+"  ");
        int start=heading.length();
        heading.append(String.valueOf(places.length()));
        heading.setSpan(new ForegroundColorSpan(StudyActivity.MUTED),start,heading.length(),0);
        TextView label=app.label("",17,true);
        label.setText(heading);
        label.setPadding(0,app.dp(18),0,app.dp(6));
        app.panel.addView(label);
        for(int i=0;i<places.length();i++) {
            JSONObject p=places.optJSONObject(i);
            String id=p.optString("id");
            View rule=new View(app);
            rule.setBackgroundColor(StudyActivity.LINE);
            app.panel.addView(rule,-1,app.dp(1));
            TextView row=app.label(p.optString("name"),16,false);
            row.setTextColor(StudyActivity.INK);
            row.setMinHeight(app.dp(44));
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(app.dp(8),app.dp(6),app.dp(8),app.dp(6));
            app.panel.addView(row);
            if(!selectable) continue;
            rows.put(id,row);
            styleRow(row,false);
            row.setOnClickListener(v->{if(!app.isWorking()) choose(id,true);});
        }
    }
    private static void styleRow(TextView row,boolean picked) {
        row.setBackground(new RippleDrawable(ColorStateList.valueOf(0x200b4f6c),
            new ColorDrawable(picked?PICKED_ROW:StudyActivity.PAPER),null));
        row.setTypeface(null,picked?Typeface.BOLD:Typeface.NORMAL);
        row.setSelected(picked);
    }
    private void submit() {
        draft=answer.getText().toString().trim();
        if(draft.isEmpty()) {answer.setError("Enter a place name.");return;}
        app.keyboardOff();
        app.request(route()+"/answer","POST",StudyActivity.obj("round",progress.optString("round"),"countryId",selected,"text",draft),r->{
            boolean correct=r.optBoolean("correct");
            if(correct){selected="";draft="";}
            update(r);
            if(!correct) app.message(r.optBoolean("spellingHint")?"Check the spelling.":"Try another name.");
        });
    }
}
