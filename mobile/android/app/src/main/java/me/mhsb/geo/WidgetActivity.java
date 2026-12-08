package me.mhsb.geo;

import android.app.Activity;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.graphics.drawable.StateListDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

/** Builds the app's plain widgets: rows, columns, labels, buttons, text fields and menu rows. */
abstract class WidgetActivity extends Activity {
    static final int INK = 0xff173540, MUTED = 0xff766d60, ACCENT = 0xff0b4f6c, LINE = 0xffe5e1dc, PAPER = 0xffffffff, BACK = 0xfff4efe5;

    /** Whether background work is running. Buttons and menu rows ignore taps while it runs. */
    abstract boolean isWorking();

    int dp(float n) {
        return Math.round(n * getResources().getDisplayMetrics().density);
    }
    LinearLayout column() {
        LinearLayout x = new LinearLayout(this);
        x.setOrientation(LinearLayout.VERTICAL);
        return x;
    }
    LinearLayout row() {
        LinearLayout x = new LinearLayout(this);
        x.setOrientation(LinearLayout.HORIZONTAL);
        return x;
    }
    LinearLayout.LayoutParams weight() {
        return new LinearLayout.LayoutParams(0, -2, 1);
    }
    TextView label(String text, int size, boolean bold) {
        TextView v = new TextView(this);
        v.setText(text);
        v.setTextSize(size);
        v.setTextColor(bold ? INK : MUTED);
        if (bold)
            v.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        if (size >= 19) v.setLetterSpacing(-.03f);
        v.setPadding(0,dp(3),0,dp(3));
        return v;
    }
    Button button(LinearLayout parent, String name, Runnable click) {
        return immediateButton(parent, name, () -> { if (!isWorking()) click.run(); });
    }
    Button immediateButton(LinearLayout parent, String name, Runnable click) {
        return actionButton(parent, name, v -> click.run());
    }
    Button actionButton(LinearLayout parent, String name, View.OnClickListener click) {
        Button v = new Button(this, null, android.R.attr.borderlessButtonStyle);
        v.setText(name);
        v.setAllCaps(false);
        v.setMinWidth(0);
        v.setMinimumWidth(0);
        v.setTextColor(INK);
        v.setTextSize(14);
        v.setMinHeight(dp(44));
        v.setPadding(dp(12),dp(5),dp(12),dp(5));
        v.setLetterSpacing(0);
        v.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        styleButton(v,PAPER,LINE,INK);
        v.setOnClickListener(click);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(parent.getOrientation()==LinearLayout.VERTICAL ? -1 : -2,-2);
        if (parent.getOrientation()==LinearLayout.VERTICAL) lp.topMargin=dp(6);
        else lp.setMarginStart(dp(4));
        parent.addView(v,lp);
        return v;
    }
    GradientDrawable surface(int fill, int edge, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(fill);
        shape.setCornerRadius(dp(radius));
        if (edge != Color.TRANSPARENT) shape.setStroke(dp(1), edge);
        return shape;
    }
    void styleButton(Button b, int fill, int edge, int ink) {
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(0x200b4f6c), surface(fill, edge, 6), null));
        b.setTextColor(new ColorStateList(new int[][]{{-android.R.attr.state_enabled},{}},new int[]{0xff8c8273,ink}));
    }
    EditText field(String hint) {
        EditText input = new EditText(this);
        input.setSingleLine();
        input.setHint(hint);
        input.setTextColor(INK);
        input.setHintTextColor(MUTED);
        input.setTextSize(16);
        input.setPadding(dp(12),dp(6),dp(12),dp(6));
        input.setMinHeight(dp(48));
        StateListDrawable outline = new StateListDrawable();
        outline.addState(new int[]{android.R.attr.state_focused}, surface(PAPER,ACCENT,6));
        outline.addState(new int[]{}, surface(PAPER,LINE,6));
        input.setBackground(outline);
        input.setImeOptions(EditorInfo.IME_ACTION_DONE | EditorInfo.IME_FLAG_NO_EXTRACT_UI | EditorInfo.IME_FLAG_NO_FULLSCREEN);
        return input;
    }
    EditText answerField(String hint) {
        EditText input = field(hint);
        input.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        return input;
    }
    void menuRow(LinearLayout card, String title, String value, Runnable action) {
        if (card.getChildCount()>0) {
            View line = new View(this);
            line.setBackgroundColor(LINE);
            card.addView(line,-1,dp(1));
        }
        LinearLayout row = row();
        row.setMinimumHeight(dp(48));
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setFocusable(true);
        row.setBackground(new RippleDrawable(ColorStateList.valueOf(0x180b4f6c),null,new ColorDrawable(PAPER)));
        row.addView(label(title,15,true),weight());
        TextView end = label(value.isEmpty() ? "›" : value+"   ›",14,false);
        end.setPadding(dp(10),0,0,0);
        end.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        row.setContentDescription(value.isEmpty() ? title : title+", "+value);
        row.addView(end);
        row.setOnClickListener(v -> { if (!isWorking()) action.run(); });
        card.addView(row);
    }
    void primary(Button b) {
        styleButton(b,ACCENT,ACCENT,PAPER);
    }
}
