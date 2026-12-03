package me.mhsb.geo;

import android.app.AlertDialog;
import android.text.InputType;
import android.widget.EditText;
import java.io.InputStream;
import java.util.*;
import org.json.*;

final class SettingsScreen {
    private final StudyActivity app;
    private JSONObject settings;
    private android.widget.LinearLayout group;
    static final String[] DECKS = {"geography","outlines","flags","capitals","populations","vocabulary"};
    static final String[] TITLES = {"Geography","Country outlines","Flags","Capitals","City populations","Geography vocabulary"};
    static final String[][] DIRECTIONS = {{"locate","identify"},{"outline"},{"flag","fromFlag"},{"capital","fromCapital"},{"population"},{"term","define"}};
    private static final String[][] DIRECTION_NAMES = {{"Place → map","Map → place"},{"Outline → country"},{"Place → flag","Flag → place"},{"Place → capital","Capital → place"},{"City → population"},{"Definition → word","Word → definition"}};
    private static final String[] KINDS = {"country","territory","water","lake","smallLake","river","range","desert","region","usState","canadaProvince","australiaState"};
    private static final String[] KIND_NAMES = {"Countries","Territories and islands","Oceans, seas & gulfs","Inland lakes","Small lakes","Rivers","Mountain ranges","Deserts","Regions and continents","US states","Canadian provinces and territories","Australian states and territories"};
    SettingsScreen(StudyActivity app) { this.app = app; }

    void open() {
        app.retry("Settings", this::open);
        app.addCloudSettings();
        app.request("settings", "GET", null, this::render);
    }

    void pickDeck(Runnable changed) {
        app.request("settings","GET",null,data->{
            settings=data;
            List<Integer> enabled=new ArrayList<>();
            Set<String> modes=selections("modes");
            for (int i=0;i<DECKS.length;i++)
                if (!Collections.disjoint(modes,Arrays.asList(DIRECTIONS[i]))) enabled.add(i);
            String[] labels=new String[enabled.size()];
            int selected=-1;
            for (int i=0;i<labels.length;i++) {
                int index=enabled.get(i);
                labels[i]=TITLES[index];
                if (DECKS[index].equals(settings.optString("activeDeck"))) selected=i;
            }
            new AlertDialog.Builder(app).setTitle("Study deck").setSingleChoiceItems(labels,selected,(dialog,i)->{
                dialog.dismiss();
                app.request("settings","PATCH",StudyActivity.obj("activeDeck",DECKS[enabled.get(i)]),ignored->changed.run());
            }).setNegativeButton("Cancel",null).show();
        });
    }
    private void save(String key, Object value) {
        app.request("settings", "PATCH", StudyActivity.obj(key,value), this::render);
    }
    private Set<String> selections(String key) {
        Set<String> result = new LinkedHashSet<>();
        JSONArray a = settings.optJSONArray(key);
        if (a != null) for (int i=0;i<a.length();i++) result.add(a.optString(i));
        return result;
    }
    private void action(String text, Runnable click) {
        String[] parts = text.split(" · ", 2);
        app.menuRow(group,parts[0],parts.length == 2 ? parts[1] : "",click);
    }

    private void render(JSONObject data) {
        settings = data;
        app.resetPanel();
        app.panel.addView(app.label("settings",24,true));
        group = app.group("Study schedule");
        number("New cards per day","newPerDay",500);
        number("Reviews per day","reviewsPerDay",5000);
        int retention = (int)Math.round(settings.optDouble("retention")*100);
        String[] rates = {"80%","85%","90%","95%","97%"};
        action("Target retention · " + retention + "%", () -> new AlertDialog.Builder(app)
            .setTitle("Target retention").setItems(rates,(d,i)->save("retention",
                Integer.parseInt(rates[i].replace("%",""))/100.0)).show());
        boolean bury = settings.optBoolean("burySiblings");
        android.widget.CheckBox reverse = new android.widget.CheckBox(app);
        reverse.setText("Separate reverse cards"); reverse.setChecked(bury);
        reverse.setOnClickListener(v -> { reverse.setChecked(bury); save("burySiblings",!bury); });
        group.addView(reverse);
        group = app.group("Places");
        String[] regions = {"Africa","Asia","Europe","North America","Oceania","South America","World","Antarctica"};
        multi("Parts of the world","regions",regions,regions);
        multi("Place types","kinds",KINDS,KIND_NAMES);
        action("Cities by country · " + selections("cityCountries").size(), this::cities);
        Set<String> modes = selections("modes");
        List<Integer> enabled = new ArrayList<>();
        List<String> directionKeys = new ArrayList<>(), directionNames = new ArrayList<>();
        for (int i=0;i<DECKS.length;i++) {
            boolean on = !Collections.disjoint(modes,Arrays.asList(DIRECTIONS[i]));
            if (on) enabled.add(i);
            if (on || i==0) {
                Collections.addAll(directionKeys,DIRECTIONS[i]);
                Collections.addAll(directionNames,DIRECTION_NAMES[i]);
            }
        }
        group = app.group("Study decks");
        action("Other study decks", () -> {
            boolean[] checks = new boolean[DECKS.length-1];
            for (int i=0;i<checks.length;i++) checks[i]=enabled.contains(i+1);
            new AlertDialog.Builder(app).setTitle("Other study decks")
                .setMultiChoiceItems(Arrays.copyOfRange(TITLES,1,TITLES.length),checks,(d,i,on)->checks[i]=on)
                .setNegativeButton("Cancel",null).setPositiveButton("Save",(d,w)->{
                    Set<String> next=selections("modes");
                    for(int i=0;i<checks.length;i++) {
                        if(!checks[i]) next.removeAll(Arrays.asList(DIRECTIONS[i+1]));
                        else if(!enabled.contains(i+1)) Collections.addAll(next,DIRECTIONS[i+1]);
                    }
                    if(next.isEmpty()) Collections.addAll(next,DIRECTIONS[0]);
                    save("modes",new JSONArray(next));
                }).show();
        });
        multi("Question directions","modes",directionKeys.toArray(new String[0]),directionNames.toArray(new String[0]));
        List<String> choices = new ArrayList<>();
        for(int i:enabled) choices.add(TITLES[i]);
        int active = Arrays.asList(DECKS).indexOf(settings.optString("activeDeck","geography"));
        action("Active study deck · " + TITLES[Math.max(0,active)], () -> new AlertDialog.Builder(app)
            .setTitle("Study deck").setItems(choices.toArray(new String[0]),(d,i)->save("activeDeck",DECKS[enabled.get(i)])).show());
        group = app.group("Reference");
        action("Words and definitions",()->app.request("vocabulary","GET",null,r->reference(r.optJSONArray("items"),false)));
        action("Review lake sizes",()->app.request("lake-review","GET",null,r->reference(r.optJSONArray("lakes"),true)));
        number("Large lake cutoff (km²)","lakeCutoffKm2",Integer.MAX_VALUE);
        number("Minimum lake size (km²)","lakeMinimumKm2",Integer.MAX_VALUE);
        app.addCloudSettings();
    }
    private void reference(JSONArray list, boolean lakes) {
        List<JSONObject> rows=new ArrayList<>();
        for(int i=0;i<list.length();i++) rows.add(list.optJSONObject(i));
        if(lakes) rows.sort((a,b)->Double.compare(b.optDouble("area"),a.optDouble("area")));
        List<String> labels=new ArrayList<>();
        for(JSONObject row:rows) labels.add(lakes ? row.optString("name")+" · "+Math.round(row.optDouble("area"))+" km²" :
            row.optString("term")+"\n"+row.optString("definition"));
        new AlertDialog.Builder(app).setTitle(lakes?"Lake areas":"Words and definitions")
            .setItems(labels.toArray(new String[0]),null).setNegativeButton("Close",null).show();
    }
    private void number(String title,String key,int max) {
        int n=settings.optInt(key);
        action(title+" · "+n,()->{
            EditText input=new EditText(app);
            input.setSingleLine(); input.setInputType(InputType.TYPE_CLASS_NUMBER);
            input.setText(Integer.toString(n)); input.selectAll();
            AlertDialog dialog=new AlertDialog.Builder(app).setTitle(title).setView(input)
                .setNegativeButton("Cancel",null).setPositiveButton("Save",null).create();
            dialog.show();
            dialog.getButton(-1).setOnClickListener(v->{
                try {
                    int value=Integer.parseInt(input.getText().toString());
                    if(value<0 || value>max) throw new NumberFormatException();
                    dialog.dismiss(); save(key,value);
                } catch(NumberFormatException e) { input.setError("Enter a number from 0 to "+max); }
            });
        });
    }
    private void multi(String title,String key,String[] keys,String[] labels) {
        action(title+" · "+selections(key).size(),()->choose(title,key,keys,labels));
    }
    private void choose(String title,String key,String[] keys,String[] labels) {
        Set<String> selected=selections(key);
        boolean[] checks=new boolean[keys.length];
        for(int i=0;i<checks.length;i++) checks[i]=selected.contains(keys[i]);
        new AlertDialog.Builder(app).setTitle(title).setMultiChoiceItems(labels,checks,(d,i,on)->{
            if(on) selected.add(keys[i]); else selected.remove(keys[i]);
        }).setNegativeButton("Cancel",null).setPositiveButton("Save",(d,w)->{
            if(key.equals("modes") && selected.isEmpty()) {app.message("Choose at least one question direction.");return;}
            save(key,new JSONArray(selected));
        }).show();
    }
    private void cities() {
        try(InputStream in=app.getAssets().open("cityCountries.json"); Scanner scan=new Scanner(in,"UTF-8")) {
            JSONArray codes=new JSONArray(scan.useDelimiter("\\A").next());
            Map<String,String> countries=new TreeMap<>();
            for(int i=0;i<codes.length();i++) {
                String code=codes.getString(i);
                countries.put(new Locale("",code).getDisplayCountry(Locale.ENGLISH),code);
            }
            choose("Cities by country","cityCountries",countries.values().toArray(new String[0]),countries.keySet().toArray(new String[0]));
        } catch(Exception e) {app.message("Could not load country choices.");}
    }
}
