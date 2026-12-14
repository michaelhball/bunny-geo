// The introduction every account meets once, and the "how bunnygeo works" page that repeats it,
// in the same words on the website and in the apps. The account's settings list the parts of the
// introduction the player has seen ("seen"), so a part seen on one device does not appear again
// on another.

// A dialog before the first question.
export const welcome = {
  key:"welcome",
  title:"welcome",
  lines:[
    "bunnygeo helps you to learn where places are in the world, starting with countries.",
    "Each day it tests you on a few new countries and reviews you on some countries you've seen before.",
    "For each country, you'll be quizzed in two different ways:\n1) given the name of a country, place it on the map\n2) given a highlighted country on the map, name it",
  ],
  start:"Start with countries",
  about:"how bunnygeo works",
};

// One line under an answer: the first time a right answer offers the rating buttons, and the
// first time a wrong answer offers only Next.
export const hints = {
  ratings:{key:"hint:ratings", text:"Note how easily you got this correct. 'Hard' brings this place back sooner, and 'Easy' later. Good is the standard choice."},
  next:{key:"hint:next", text:"Next brings the place back within a few minutes, for another try."},
};

// A note on the first screen that says no question is waiting.
export const firstDone = {
  key:"first-done",
  lines:[
    "Places you learned for the first time today will come back in a few days. You'll review those as well as more new questions. Each time you answer a question correctly, the time until you see that question again will increase.",
    "If you want to learn more than just countries, you can configure other options in the **settings** tab.",
  ],
};

// The page, reached from settings and from the welcome.
export const about = {
  title:"how bunnygeo works",
  // A blank line starts a new paragraph, a single line break starts a new line, and **two stars**
  // around words make them bold. A tab's name in bold links to that tab.
  sections:[
    {heading:"studying", text:"Each day, bunnygeo tests you on some new places and reviews you on places you've seen before. A study day starts / ends at 4am in your local time."},
    {heading:"questions", text:"bunnygeo quizzes you on each place in two main ways:\n1) given the name of a place, place it on the map\n2) given a highlighted place on the map, name it\n\nFor rivers, mountain ranges, and deserts, you can configure a third kind of question in the **settings** tab: given the name of a place, select all countries that the place lies in.\n\nYou won't be asked more than one kind of question about a single place per day."},
    {heading:"ratings", text:"After answering a question correctly, you need to rate how easily you got it right with 'Hard', 'Good', or 'Easy'. These answers determine how soon you'll be asked that question again. If you get an answer wrong, 'Next' is the only button shown, and your learning progress on that question will be reset. If you get an answer close (e.g. a small spelling mistake), or if bunnygeo cannot grade an answer, you'll be asked to judge yourself whether or not you got it right."},
    {heading:"new questions", text:"You need to get a new question right twice on the first day. After the first right answer, the questions come back 5 or 10 minutes later depending on whether you rated your correct answer as \"Hard\" or \"Good\". If you rated your correct answer as \"Easy\" the first time you see a new question, you won't see that question again until the next day. After a wrong answer to a new question, it comes back one minute later. The default settings show 15 new questions per day; that number is configurable in the **settings** tab."},
    {heading:"reviews", text:"After you've learned the answer to a new question, it comes back after some days. Each time you get the answer to that question right, the gap until you see it again becomes longer. bunnygeo sets each gap so that you're about 90% likely to remember the answer to that question, based on your history of ratings on that question so far. If you get the answer to a review question wrong, you'll have to get it right again that day, and your progress on that question will restart."},
    {heading:"counts", text:"The **study** tab shows the number of new and review questions you should answer today. The questions marked as \"learning\" are those that you've already seen today, but that you need to answer again."},
    {heading:"more to study", text:"The default settings start you with learning the world's countries. You can add many more kinds of questions into the mix: US states, Canadian provinces, seas, lakes, deserts, rivers, mountain ranges, etc. You can also limit your study to certain world regions."},
    {heading:"browse, games, and stats", text:"**browse** lists every place in your current collection and tells when you'll next be shown each question about that place.\n\n**games** has map games for countries by continent, US states, deserts, and mountain ranges. These do not affect your learning schedule.\n\n**stats** shows your reviews by day and how well you remember places after each gap."},
    {heading:"phones", text:"The Android and iOS apps study on their own. In their settings, they can link an invited account, so the phone and the website share one history and one set of settings."},
  ],
  again:"Show the introduction again",
};

export const introductionKeys = [welcome.key, ...Object.values(hints).map(hint => hint.key), firstDone.key];
