# Everything family-hub does

Every card and page, in detail. The cards and extras can be turned off in Settings,
and the ones that need a camera, a sensor or another service stay hidden until you
connect it. For the short version see the [README](../README.md).

## Wall (1920×1080)

*One page, six themes, six accent colors, six column styles.*

Chores, then calendar and to-dos, then cameras, then weather, laundry, climate,
fleet and the 3D printer, all in one card system. **Six themes** (light, soft, blue,
gray, black, and **Day and night**, which is light while the sun is up and gray
after it sets, by your own sunrise and sunset) **with a pick-your-accent color**
(green, cyan, violet, orchid, slate or amber), set from the wall itself or any
phone and remembered per device.

Add one in Settings, **Cameras**. Pick its brand, type its address and sign-in (or
paste its link), and you see its picture before it goes on the wall.

A camera's picture fills its card edge to edge. The camera's name sits at the
bottom left and "Live" at the bottom right, so the top of the picture stays
clear for the time stamp many cameras burn into it. It fades in when it
arrives. A camera that answers but
has no video yet keeps its picture, dimmed, and says "Connecting"; one with no
picture at all folds to a slim line that says "Offline". Tap a picture for
full screen, and pinch to zoom.

**Six column styles** change how the wall is divided without making any card
smaller. Plain, Panels (a tray behind each column), Lines, Spotlight (the chores
get a tray in your accent color), Sheets (each column is one calm sheet) and
Banners (a band of color behind every title). A phone has one column, so it
offers Plain and Banners, under **Title style**.

## Phone / tablet (≤1000px)

*The same page, with tabs along the bottom.*

The same page reflows to bottom tabs: Chores / To-Dos / Calendar / Cameras /
Weather / Laundry. On iPhone, open the hub in **Safari** and use Share →
**Add to Home Screen** for a full-screen app with no browser toolbar (and no browser
quirks); a normal browser tab also self-heals the occasional stuck-height reload
on its own.

## Chores

*A card per person, turns that rotate, streaks.*

Per-person cards in each person's color. Each card starts with a ring for
today, one piece for each chore, lit as each is ticked; it carries no number,
and screen readers hear the count in words ("2 of 5 done"). A day with no
chores for someone who has them on other days counts as finished: the card has
its color, its check and "All done" from the start. A day away, and a person
with no chores set up yet, shows a dotted ring and never looks finished. When
the last chore is ticked the top of the card turns the person's color with a check
and "All done": it sweeps in once on the screen that saw the tick, never on a
reload or a refresh, and stops under reduced motion. On that color everything
is drawn in black or white, whichever reads on it (any custom color reaches
4.5 to 1), and the week squares are told by shape: solid for done, an empty
box for missed, half for part done or saved. Rows on the card never change
places. Also: streaks (🔥), a 7-day week strip,
deterministic rotations (a new person each time, or one person for the whole
week and the next person next week), every-other-week and every-few-days
schedules, one-time chores due on a single date, a browsable day history, an
away/pause mode so a trip never breaks a streak, and a one-shot confetti
celebration when someone clears their day.

Tap a name to open that person big: today's chores, their streak and week,
shields, wallet and every badge. Chores tick with one tap there too, and
**Edit chores** there adds, changes or deletes that person's.

On the opened chores page, what is left leads in bigger rows and done chores
sink to the bottom. A row just ticked holds its place for two seconds (and for
as long as someone keeps tapping) before it moves, so a second tap unticks the
same chore; keyboard focus stays on it. Another day is sorted at once and
cannot be ticked.

Tap **Chores** for everyone's full list. On a wall or laptop each person gets a column,
side by side; a phone keeps one long list.

![The chores page in a Halloween look and the to-do page in a Christmas look, each filling the screen](pages.jpg)

## Chore wallet (optional)

*Pay for chores, bonuses for long streaks, badges to collect.*

Each house chore adds money to a wallet on that person's card, and a long streak
earns more: a bonus at set days (default $100 at 100 days), higher pay per
chore, or both. Every bonus reached leaves a gold badge on the streak for good.
After the last bonus the count keeps going, or starts over at 1 if you prefer.
Streaks count calendar days, so a light schedule moves as fast as a full one,
and shields let one missed day pass without starting over. Everyone gets one
free shield to start (once; a reset doesn't bring it back), then earns more. A
missed day uses a shield by itself, and the next day the card asks: **Keep my
streak**, or **Start over at 0** to keep the shield for a longer streak (with an
Undo until midnight). If nobody answers, the streak goes on. A shield is never used on a streak of 0. Personal
goals (reading, vitamins) stay on the card without earning. Settings shows the
projected cost per week, month and year before you save, and keeps each child's
payouts. Under each wallet it sums up what came in since the last full payout ("Since
Nov 26: 12 chores, $3.60. Streak 47 days."); tapping Paid zeroes the wallet and
starts that summary over, so there is nothing else to reset. Paid is also one
tap from the wall: tap the wallet on a card to see what it's for and mark it
paid (the parent PIN still applies). To cash out only part of it, pick or type
an amount there first (**Pay part** in Settings opens the same box): the rest
stays in the wallet, and the summary says how much was already paid. Each person has an **Earns money** switch
(on by default): off is streak only, for someone who keeps a streak but isn't
paid. Their card shows the streak and shields with no wallet, their chores add
nothing, no streak bonus pays, and they drop out of the projected cost. An
optional parent PIN guards the money settings, payouts, the Earns money switch,
fixes to old days, and adding, changing or deleting a house chore (a personal goal,
a one-time item or a new name never asks). Off until a parent turns it on in Settings.
**Hitting a milestone takes over the whole screen.** Bulbs spell the number and light one at
a time in that person's color, then their name and the money land with
fireworks. It plays the moment the milestone is reached, on every screen that is
open right then (a dim wall only if someone is at it), and never just because you
opened the hub. The card stays gold
through the next day, with a gold name, sparkles on its ring and a button to play
it again. The week before, the card counts down the days and glows a little
more each one.

## Calendar

*Everyone's calendars, by day, week and month.*

Google Calendar, iCloud and any ICS feed (school, sports, holidays) together, each
in its own color. Add one from Settings by pasting its link; the hub checks it
and names it for you. [How to connect them](configuration.md#calendars-add-one-from-settings).

**On the home page** today has a card of its own: what is over goes small and
faint, the thing happening now sits on one filled plate ("Now, until 3:15pm"),
and what is still to come is in the largest type, so the day reads from across
the room. The next days follow as one list, each with its date on the left. A
trip or a stay shows in full once ("Day 2 of 4") and then as one slim line on
the days after, so a week away is not seven big rows. On the wall the list
scrolls in its own box (a button names the days still below, and it returns to
today by itself). After 5pm the evening view folds what is over and lights up
tomorrow once today has nothing left.

**Opened**, the month fills the screen. A crowded week is taller and a quiet
one shorter, so far less ends up behind "+3 more". A stay is one bar across its
days, with an arrow where it runs into the next week. Tap a day and it opens
beside the month with every event, who it belongs to, the place and the note;
tap an event for its card. An empty day names the next thing on the calendar.
A second tap, the ✕ or Escape shuts the day. **Week** shows seven days as the
same list as the home page. On a phone the month is bars and dots with the
tapped day listed under it, today's to begin with.

**Holidays and birthdays** get a small picture beside the day: a tree, a
pumpkin, a cake. A holiday picture needs the title to be the holiday itself
("Christmas Day", "Halloween"), so "Christmas dinner" stays an ordinary event,
and any other day on a holidays calendar gets a star. A birthday and a holiday
on the same day show both.

**Family birthdays.** A birthday set for a person in Settings, People shows on
the calendar every year with the cake, with no age. If one of your calendars
already has that person's birthday on the day, it is shown once, not twice.
That needs an all-day event whose whole title is the birthday ("Ava's
birthday", "Birthday: Ava", "Happy birthday Ava", "Ava's 9th birthday"), by
the same rules the birthday greeting uses. A party, an errand ("Buy gift for
Ava's birthday") or somebody else with a like name ("Mary Ann" for Ann, "Aunt
Rose" for Rose) does not count, so the cake still shows. When the hub cannot
tell, it shows the cake: twice is better than never. A typed birthday is not
something a calendar sent, so a day past what the calendars have sent still
says "not synced" beside the cake. In the month, up to three small pictures
sit by a day number (two on a phone), people first; one holiday on two
calendars counts once, and anything that does not fit is counted in that
day's "+N more". Someone born on
February 29 gets the 28th in other years. Turn it off under Settings, What's
on the wall, **Birthdays on the calendar**.

Each calendar keeps its own color (your Google sidebar colors come along), and
words on a color are black or white, whichever reads better. The wall's **↻**
button pulls the calendars right away (it waits up to 10 seconds) and then
reloads the page, so a change made a minute ago shows without waiting for the
5-minute sync. The wall shows events; add and change them in your own calendar
app.

## To-Dos

*One shared list, sorted into now, soon and later.*

One shared household list for the stuff that isn't a scheduled chore. Anyone
adds, anyone checks off. Grouped Now / Soon / Later, items carry over until
done. The wall card shows Now and Soon and says how many wait under Later; Now
leads in bigger words. The check is the one chores use. A checked item keeps its
place for about two seconds, so nothing moves under a finger, then stays
struck-through for five minutes (tap it again to undo) and moves to a 30-day
"Recently done" list that can put it back. In the full list Now is the wide
column. Drag an item by its handle to another list or another place in its list
(touch, mouse or arrow keys), or tap it to rename it, move it or delete it. A
save that fails says so and leaves the item as it was.

The list can live in **iCloud Reminders** instead, so the wall and the family's
iPhones share it. The hub only reads it until you turn on **Reminders can be checked
off here**. Then a reminder ticked on the hub stays up for five minutes on that
screen, struck through, so it can be unticked. A person's chores can also be
copied to a Reminders list of their own.
See [iCloud with your own account](configuration.md#icloud-with-your-own-account).

## Laundry

*How long is left, and whether the wash is still waiting.*

Washer + dryer as porthole cards fed by Home Assistant. The ring around each
door shows how much of the cycle is left (against the machine's own cycle length
when HA reports one, else a 60-minute dial), the drum tumbles while a cycle runs
(wash water and suds in the washer, a heat glow in the dryer), and the words say
what the machine is doing ("Sensing load", "Rinsing", "Cooling, almost done"). A
finished load shows a check with *when* it finished, held for half an hour even
after the machine shuts itself down. If the load finishes while the page is
open, the check pops once, the way a ticked chore does; opening or refreshing
the page never replays it. After that a finished **wash** turns amber
and reads **Waiting** until the load is moved: the dryer starting, or the washer
being turned on, ends it (a wet load can sit for hours; this household's median
was about 100 minutes). It gives up after 12 hours, and then the card keeps a
quiet "last load" line. Errors name the fault when the machine does ("won't
drain", "load is unbalanced"), and a delayed start says when it will start. LG's
placeholder "1 min left" at the start of a dryer cycle is caught and replaced
with the real length. The card is real-time: a server-side watcher re-reads Home
Assistant every 5 seconds for the whole cycle and pushes each change to open
walls over a live stream (`GET /api/laundry/stream`, server-sent events), so a
status change shows in seconds. Machines that power themselves off right after
the end-of-cycle chime can't slip through, and a finish that still lands between
reads is reconstructed and shown as Done. Every observed phase transition is
also logged in the database (`GET /api/laundry/log`, a year of cycle history,
covered by the standard backups) so the finish heuristics can be tuned from real
cycles, and because the server does the observing, the log fills even with no
wall open. Built for LG ThinQ's sensors, but any HA integration exposing a
status enum + a remaining-time timestamp works. Fails soft like weather/climate.

## Weather & climate

*The forecast, plus every room's temperature.*

A weather card you read from across the room, and a per-room indoor climate
card (temp + humidity, with a warn state when a room runs hot or a sensor goes
stale). Tap the title of either to open your full weather or climate dashboard.
Both fail soft: a dead feed quietly hides its card, never the wall.

Each room's tile is tinted by its temperature, from a soft blue for a cool room
to coral for a warm one, and plain near 71. A room warns in amber under 62
and in red under 58, as before, and the amber or red always replaces the tint.
The exception is a room whose name says it is unheated (it contains garage,
crawl, basement, cellar, attic or the word shed, in any case): that one is only cool
from 55 to 62 and turns red under 55. Any other name keeps the normal
warnings. 80 and up still warns in every room. An arrow beside the temperature
shows a room that moved a degree or more in the last hour, when the climate
feed sends each room's change (`trend_f`); a stale room never shows one. Amber
and red are kept for warnings, and a humidity warning is the strongest thing
on the card: a filled pill that says which way it is off ("62% high", "22%
low"), using the same limits as before. The line under the rooms gives the
indoor humidity and dew point in words.

The top of the weather card is the sky outside: a real picture of the weather
(clear, partly cloudy, overcast, rain, storm, snow or fog) at this time of day
(dawn, day, dusk or night), with the temperature large over it. Clouds drift
with the real wind, faster and rain more slanted when it blows; the sun and
the moon (in its real phase) sit where the day puts them; a storm glows with
far lightning now and then, softly and never as a strobe. A weather alert that
is in force right now shows as a pill in the sky, red for a warning, amber for
a watch, gray for an advisory, and goes the minute it ends.

Under the sky:

- **The day's curve.** 24 hours of temperature around now, with night shaded,
  the sunrise and sunset marked, the high and low labeled, and a blue bar for
  each coming hour's chance of rain with the highest one labeled.
- **Five readings.** UV, air quality, humidity, dew point and wind (with a
  gust when it is really gusting, else where it blows from). A number out of
  its healthy range turns amber or red.
- **Five days.** Each with a drawn mark, the chance of rain when it is 20% or
  more, and the high and low.

On a phone the sky is taller, the temperature bigger, and the five days are
rows with a bar showing where each day sits in the week's range.

All motion stops under reduced motion and while the page is hidden. Only the
sky picture in use and the next one are loaded. Anything the feed does not
have is simply left off: no rain bars without hourly rain chances, no percent
without a daily one, no alert pill without a live alert. The weather feed's
shape is documented in [`docs/weather-feed.md`](weather-feed.md).

## Right now line

*What matters this minute, readable from the doorway.*

One line at the top of the wall, and above the chores on a phone. It names an
event about to start, a load that is done, a washer or printer that needs a
look, and after 4pm a big count of the chores and personal goals still open,
with each person's own number in their color. If the hub stops answering, it
says since when. Three things at most, the most pressing first, and a tap goes
to it. When nothing needs you the line is not there. Its switch is in Settings.

## Evening view

*After 5pm, the wall turns to what is left and what is next.*

Finished chores and events fold into one line, chores still open move to the top
of each card, and tomorrow takes the highlight once today is over. A tap opens a
folded line, and a chore just ticked stays put for a moment so the next tap
lands right. Every card keeps its place. Its switch is in Settings.

## The whole picture, for a moment

*Twice an hour, the wall steps aside.*

With a seasonal look on, and nobody at the wall for five minutes, the cards fade
for a few seconds so the whole picture shows, with its lights and whatever is
falling. The far view steps aside the same way. A touch brings the cards straight back and still does its job, so a
chore is never two taps. It waits when a load is done, an event is close or
something is wrong, and it rests at night, on phones and with reduced motion.
Turn it off for a screen under **Settings**, **Screen**.

## Far view

*Read the wall from across the room.*

Leave the wall alone for two minutes and the clock, the next event, the weather,
laundry and the first two cameras get big. The chores stay exactly where they
are, and one tap still checks one off. A tap anywhere else brings the full page
back. Off until you turn it on, for each screen, under **Settings**, **Screen**.
Phones never use it.

![The far view: chores on the left, a big clock, next event, weather and laundry, and two large cameras, in a Christmas look](far.jpg)

## Seasonal looks

*113 looks from fall leaves to cherry blossom. [See ten up close](looks.md).*

Tap the gear, open **Look** and pick **Follow the calendar**: a photograph, a painting or a picture made for the season fills the screen and the dashboard floats on it as frosted glass in your theme's
colors, leaves fall at two depths (over the cards and softly behind them), and a
matching accent and a small mark sit beside the wordmark. Fall (Sep 1 to Nov 30)
has nine looks, with **Aspen Grove** (the default), Misty Road, Maple Sky, Aspen Sky,
Autumn Road, Lake Cabin, Apple Orchard, Reading Nook and a painting by Cropsey. A garland of
maple leaves and acorns hangs under the top bar, and every ten minutes a gust catches the
falling leaves. A few more come down on the first day of fall. **Halloween** takes October with sixteen looks: **Pumpkin Porch** (the
default), Haunted Mansion, Pumpkin Path, Front Porch, Pumpkin Village, Main Street,
Treehouse Village, Ghost Ship, Iron Gate, Candy Window, Witch's Kitchen, Lantern Night,
Witching Hour, Haunted Pines, Moonrise and Bare Branches. Bats cross the sky, a spider lets
itself down on its thread, another lives on the glass, webs hang in the corners, fog
drifts along the ground, and now and then a pair of eyes blinks and is gone. On Halloween
night, from 5 pm, more bats come out and the lights breathe slowly.
**Thanksgiving** takes November with twelve looks: **Harvest Table** (the default), Pie
Window, Harvest Porch, Farmhouse, Barn Lights, Village Bridge, Pumpkin Patch, Golden Hour,
Cranberry Bog, Corn Shocks, Hudson Autumn and Monet's Wheat Stacks. Candles glow, a garland
of wheat, little pumpkins and cranberries hangs under the top bar, leaves fall in each
photo's colors, and a skein of geese crosses the sky now and then. On Thanksgiving Day a
pie steams in the empty space under the shortest column.
**Christmas** runs to December 26 with nineteen looks, from festive scenes like
**Santa and the Moon** (the default), Santa's Lantern, Reindeer, Santa's Workshop, a
Christmas market and a snow globe to a quiet cabin, a 1916 painting and a close-up of
nothing but tree lights: windows and string lights twinkle and snow drifts past. The clock counts the sleeps until
Christmas, and Santa's sleigh crosses under the top bar at 6 and 8 in the
evening, and every half hour from 5 on Christmas Eve. **New Year's** (Dec 27 to Jan 2)
lights fireworks over a **Mountain Village** (the default), a harbor, a castle,
a city, a party table and more, nine looks in all, with gold lights under the top bar, glitter
on the cards and foil confetti drifting down. A soft firework opens in the sky
about once a minute, and at midnight on December 31 the whole screen counts down
the last minute, then fills with fireworks. A tap closes it. **Winter** (Jan 3 to the end of
February) keeps the falling snow and frosted cards and puts the lights away,
with **Moonlit Forest** (the default), Northern Lights, Blue Dusk, Cozy Cabin,
Frozen Falls, Starry Ice, Birch Lane, Sunrise Peaks, Bluebird Morning, Frosted
Window and Pond Sunset. Icicles hang under the top bar and drip when it is above
freezing outside, the frost creeps further in overnight, the snow leans in a
breath of wind, and a few times a day a red cardinal hops up on a card for a
minute. **Valentine's Day** takes February 14 for itself with **Pink Lake** (the default),
Rose Window and Paper Hearts: a garland of felt hearts hangs under the top bar and a few
paper hearts drift down between the cards. **Spring** (March to May) has nine looks,
with **Blossom Lane** (the default), Lamb Pasture, Meadow Rainbow, Tulip Fields,
Garden Gate, Robin's Nest, Forest Falls, Rain Window and Moonlit Blossom. A blossom
branch lies under the top bar, petals drift between the cards and lean in the wind, rain
falls outside the Rain Window, and a robin drops by a few times a day. **Easter** takes the
Thursday to Sunday of Easter, whenever it falls that year, with **Bunny Garden** (the
default), Egg Meadow, Porch Basket and Egg Tree. A string of painted eggs hangs under the
top bar, and a small rabbit pops up where the robin would. **Summer** (June to August) has
ten looks with **Lake Dock** as the default, warm globe lights under the top bar,
fireflies behind the cards (from evening, or all day on the dusk pictures), dandelion
seeds over the fields, and a yellow finch that drops by. The **Fourth of July**
takes July 1 to 5 with five looks, red, white and blue lights, the same
fireflies, and a soft firework in the sky about once a minute.

The looks keep the day's own light: cool and bright around sunrise, warm once the
sun sets, so slowly that nobody sees it move. With the weather card on they follow the
real weather too, one thing at a time. Real snow thickens the snow on a Christmas or
winter look, real rain falls in place of the leaves or petals, and a windy day leans
whatever is falling.

Open chores, to-dos, the calendar or one person's day and the season comes along: the
same picture behind the page, with the lights or garland across the top. It is calmer
there, and snow or leaves stay behind the cards.

When a column on the wall is short, a small piece of the season stands in the empty
space under it: pumpkins, presents, a pot of tulips, a basket of eggs. On a birthday it
is a cake with balloons.

**The wall dresses up for birthdays.** Add one for each person in Settings, under **People
and chores** (the year is optional), and on the day every screen changes: party pictures,
a string of flags, balloons floating up, and "Happy birthday, Ava! 10 today" beside the
clock. The next morning the season is back. Friends and relatives get the greeting and the
cake from the family calendar (on a day someone here has too, only a grandparent, aunt,
uncle or cousin joins them, so nobody is greeted under two names): add an all-day event like "Ava's birthday". Anything less plain (a party, an errand, a
day kept for someone you miss) stays quiet.

Each look is picked per
device in Settings, under **Look**, from live preview tiles, and none is locked
to its dates: **Follow the calendar** changes them with the season, while
**Keep one look** holds a favorite all year. Each of the five themes keeps its own
glass: Light and Soft show the photo bright and airy, Blue, Gray and Black at
dusk. Nothing moves at night or for reduced motion, and the art (public domain,
CC0, CC-BY and MIT) ships inside the app. Adding a season or holiday follows
[`docs/seasonal-looks.md`](seasonal-looks.md).

![Seasonal looks: Christmas (Santa and the Moon, Snow Globe) and Halloween (Haunted Mansion, Pumpkin Path)](seasons.jpg)

## Year in review

*The family's year in a few pages, every December.*

From December 15 to January 2 a button on the wall and on phones opens story
pages about the year. The chores everyone did together, the busiest day, the
biggest month and the loads of laundry come first. Then each person gets a page
with their own total, best streak and top three chores, in the hub's usual order
and never ranked. It never opens by itself, reads only history the hub already
has, and waits until there are 25 finished chores to look back on. Its switch is
in Settings.

![Year in review pages on the wall and on a phone](year.jpg)

## Dimming

*Dims at night, and when nobody is home.*

Every screen dims from 10pm to 6am, and Settings, under **Dimming**, changes the
hours (a window can cross midnight or sit inside one day) or turns the
time-of-day dim off. It is one setting for the house, so every wall and phone
follows it. With Home Assistant connected, the **Dim when nobody is home**
switch (off until you turn it on) also dims the wall while the house is empty:
the hub asks Home Assistant once a minute (`zone.home`, or the people you list)
and dims after two nobody-home answers in a row. A Home Assistant that is still
starting (people read unknown), no answer, or a wall that can't reach the hub
all leave it bright, and Settings says why. Phones never dim for an empty house.
Whatever night stills or hides, an empty house does too.

## Fleet Console

*A health line for your home servers.*

An optional card proxying a separate home-lab dashboard's compact status rollup:
a system-health line ("N of M hosts up", the worst problem in words when
something's down), the vitals grid and the internet line. Rides the panels
column under Laundry (and the 3D printer card, when shown) on the wall and the
Weather tab on the phone (no tab of its own). Tap its title to open the full
dashboard full-screen, when configured. Fails soft like weather/climate; off
entirely with no `fleet` config block.

## 3D printer

*Progress, temperatures and filament.*

Its own card above Fleet, from the same rollup (a Bambu Lab printer's live MQTT
report, via the fleet console): a small drawing of the print growing on its
bed, in the color of the spool in use, with the percent as the one big number
beside it. Then the time left and when the print will be done, the layer
count, nozzle / bed / chamber temps on one line (with "heating to" while
warming up), what the printer is busy with (changing filament, leveling the
bed ...), any error code, the speed mode, and every AMS spool drawn in its
real filament color, with what's left on tagged spools and the spool feeding
the nozzle lit. The drawing shows progress, not the model (the printer sends
no picture of it), and a screen reader hears it as "Print progress, 45
percent". A paused print shows an amber pause mark, a finished one a check,
and one that finished with an error a red mark in its place. Filament units sit two across,
however many there are. An idle printer keeps its one quiet line.
Has its own switch in Settings, so either card can be turned off alone.

## Manage

*Edit people, chores and trips on the wall or a phone.*

Tap **Edit chores** on the wall's Chores page to add/edit chores and people
(rename, recolor, deactivate, or delete) right on the touchscreen, no phone
needed. Going out of town? Tap **✈ Trip** on the Chores card, pick who's going,
the day you leave and the day chores resume, and chores pause and come back on
their own. A banner on the card shows the trip with **Back early** and **Edit**,
and a trip can be planned ahead. The same page works from any browser on the
LAN, so a phone or laptop manages everything too. No app to install. The chore
form asks plain questions ("How often?", "Who does it?"), shows who does the
chore on the next few days before you save, and can add the same chore for
several people at once; the page lists every chore, including the ones not on
today.

## Settings

*One page, eleven groups, no junk drawer.*

Tap the gear. Groups sit on the left and open on the right (on a phone, a list
first, then the group), and each one says who it changes. **Look** and
**Screen** are only for the device you are holding: theme, accent color, column
style, seasonal look, going home when idle, the far view, the picture moment, and the big-wall
layout. The rest are for the whole family: **What's on the wall** (a switch for
every card), **People and chores**, the **Chore wallet**,
**Calendars and lists**, **Cameras**, **Dimming** and an optional **Parent PIN**. **Backups**,
**How it works** and **About and health** look after the hub itself. Every setting has
one plain line that says what it does, saves the moment you change it, and says
so when it could not. **Look** has a live picture of the wall (or your phone),
so you see a theme, a color or a season's photo on your own cards as you tap. With a parent PIN set, money, house chores (with the wallet on), turning a card off, deleting
a person, calendar links, cameras and signing out of iCloud ask for it.

![The Settings page: a live picture of your own wall that changes as you tap a theme, a color, a column style or a season's photo, and the list of groups on a phone](settings.jpg)

## How it works

*A plain guide built into the hub.*

A plain-words guide in Settings (gear → **How it works**), one tap-to-open topic
per feature that is turned on, so anyone in the house can find out what a card
does without asking.

## Backups

*A copy every hour, to wherever you choose.*

The hub copies its database every hour into a backup folder, and with a backup
password it also saves its settings files, locked with that password. Settings →
**Backups** shows where they go, the last good copy and a **Back up now**
button. Point the folder at a NAS and the copies leave the box (see
[Backup](backup-and-restore.md)).
