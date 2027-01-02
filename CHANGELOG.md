# Changelog

All notable changes to family-hub are recorded here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Every code-changing pull request writes its entry in its own file,
`changelog.d/<branch>.md` (see `changelog.d/README.md`); a release rolls those
fragments, and anything under `## [Unreleased]`, into a dated version via
`python scripts/release.py`.

## [Unreleased]

## [1.80.5] — 2027-01-02

### Changed

- The question after a shield saves a streak is clearer. The buttons now say **Keep my streak** (uses the shield) and **Start over at 0** (keeps the shield), in place of Keep it and Give it back. Doing nothing still keeps the streak.
- It also says what happened: yesterday wasn't finished, and a shield saved the streak.

## [1.80.4] — 2027-01-01

### Added

- One person's screen has an **Edit chores** button, so you can add, change or delete their chores right there. Tap their name to open it.
- Streak celebrations and the New Year's countdown wait until you are done editing chores there.

### Changed

- With the chore wallet on and a parent PIN set, adding, changing or deleting a house chore now asks for the PIN, all the same way. Before, only switching one between house chore and personal goal always did. Personal goals, one-time items and a new name or icon still never ask.

## [1.80.3] — 2026-12-29

### Changed

- The full-screen streak celebration plays only when the milestone is reached, on the screens that are open right then, or when you tap Play it again on the gold card. Opening the hub or the phone app never starts it.

## [1.80.2] — 2026-12-29

### Changed

- After a streak bonus, the card stays gold for that day and the whole next day, ending at midnight. It was one day longer. The gold look is the same.

## [1.80.1] — 2026-12-28

### Fixed

- The **Paid** button in Settings can't pay the same wallet twice when the hub's answer gets lost, like the Pay box. It says what was already paid, or that the wallet may already be paid when the hub didn't answer or had a problem. The reason a change to the wallet, the PIN or the backups failed no longer vanishes when the page can't load again.
- In the Pay box, clearing the typed amount, or closing the wall keyboard with ✕, goes back to the amount you tapped, also after a wrong PIN. It used to go back to paying everything.

## [1.80.0] — 2026-12-28

### Added

- Someone can now cash out part of their chore wallet. Tap the wallet on their card, or **Pay part** in Settings, pick or type an amount, then tap Paid. The rest stays in the wallet, and the history and the summary show what was paid and what is left. The summary counts from the last time the wallet was paid out in full. If the hub's answer gets lost, the Pay box looks up whether the payout went through, and tapping Paid again won't pay the same amount twice.

## [1.79.4] — 2026-12-28

### Fixed

- The cameras now show only when the hub is opened by an address or name from your home network. Before, a bad website open on a phone or computer at home could have pointed its own name at the hub and watched them. If you open the hub by a public-looking name of your own, add it to `HUB_HOSTS` in `.env` or the cameras will read offline. The hub's log names the address it refused.

## [1.79.3] — 2026-12-28

### Changed

- The gold card after a streak bonus stands out more. It has a ring of polished gold with a slowly pulsing glow, a gold name and a gold strip for playing the celebration again. A light runs along the ring and small sparkles light up on it. When that day's chores are done, the band across the top turns gold with the name in dark letters on it. Night and reduced motion keep just the still ring and the gold name.
- The card now stays gold for the day of the bonus and two more days. It was one more day. A bonus that was paid keeps its gold even if the streak breaks in those days.

## [1.79.2] — 2026-12-26

### Fixed

- The Wyze bridge no longer gets a "no audio" setting that it ignored. Camera tiles are still video only, because the hub asks for video only. The docs now say that the bridge itself does receive the cameras' sound, and the setup guide's hand-written Wyze link is video only too.
- If you run Wyze bridge 5.1 or later, it no longer saves every camera's motion clips to disk by default. Clips it already saved stay in `/media/alerts` until you delete them. To keep saving them, change `ALERTS_INTERVAL` in `docker-compose.yml`, which wins over `data/wyze.env`.

## [1.79.1] — 2026-12-26

### Changed

- A failed print no longer puts "Printer needs a look" at the top of the hub or on the far view. It still shows on the printer's own card. An error on any other print still shows in both places.

## [1.79.0] — 2026-12-26

### Added

- The weather card works with Weather Almanac, a free project anyone can run, with the five days and the coming hours filled in. The setup guide says how to connect it.

### Fixed

- On a brand-new hub, Add your family opens the form to add someone, not a page of empty lists.
- The quick start waits until the hub is ready, so its check no longer fails when typed straight away.
- Each new person starts with a color nobody has yet, not all with the same red.
- A hub with no 3D printer or home servers no longer shows "unavailable" cards for them beside the weather.
- The chore form says exactly what a personal goal leaves out, the money and the chore wallet's streak.
- A setup block for home servers that can't be used still shows its cards as unavailable, instead of hiding them.
- A brand-new hub no longer shows an error when its first two pages open at the same instant.

## [1.78.0] — 2026-12-26

### Added

- Cameras can be added, renamed and removed in Settings, on the wall or a phone. Pick the brand (UniFi Protect, Reolink, Tapo, Amcrest, Dahua, Hikvision, or any camera with an RTSP link) and see its picture before it goes on the wall.
- A new hub starts from `config.starter.json` and `go2rtc.yaml.example` as they are. The server's address and time zone in `.env` are the only things left to type in a file.
- If the sharper link for full screen doesn't work, the form says so, and why, before the camera is added.
- A camera removed while the camera server is down is taken off it as soon as it is back, even if the hub restarted in between.

### Fixed

- The list of calendars that failed to load never holds an email address, only the hub's own id for each.

## [1.77.0] — 2026-12-26

### Added

- Calendars can be added, changed and removed in Settings, on the wall or a phone. Paste a calendar's link, the hub checks it and says what it found, then pick a name and a color.
- A brand-new hub shows two buttons, one to add your family and one to add a calendar.
- If the saved calendar links can’t be read, Settings says so and never writes over them.
- A calendar whose link stops working is named in Settings, and the wall keeps the last events it saw.

## [1.76.0] — 2026-12-26

### Added

- The settings backup now also saves the camera links (`data/go2rtc.yaml`) and an iCloud login typed into Settings (`data/caldav.json`), so a new box gets them back.

### Changed

- The hub refuses changes sent by any other web page. Home Assistant, scripts and the hub's own pages work as before.
- An iCloud password, a backup password or a parent PIN can be set or removed only when the hub is opened by an address or name from your home network. If you open it by another name, or your proxy changes the `Host` header and taps are refused, list that name in `HUB_HOSTS` in `.env`.

### Fixed

- A calendar that fails to load no longer puts its private link or email address in the error it sends to the wall.

## [1.75.0] — 2026-12-26

### Changed

- A day with no chores now shows as all done. If you have chores on other days and none today, your card has your color, the check and "All done" from the start. Your streak and the week squares count the same as before, and a day away still says Away.
- On a person's own page, a day off says "All done, no chores today" in green, and only while the answer is from today.

## [1.74.2] — 2026-12-24

### Fixed

- A camera says "Connecting" at full height while the page loads, instead of a slim "Offline" line that jumped to a picture a moment later.

## [1.74.1] — 2026-12-24

### Changed

- The GitHub page shows the chores and to-do pages opened full screen in their holiday looks.

## [1.74.0] — 2026-12-24

### Changed

- House climate: each room is tinted from cool blue to warm coral by its temperature, so you can read the house at a glance. A room whose name says it is unheated (garage, crawl space, basement, cellar, attic, shed) is shown as cool from 55 to 62 degrees and turns red under 55. Every other room keeps its warnings: amber under 62, red under 58.
- House climate: an arrow shows a room that warmed or cooled a degree or more in the last hour, when the climate feed sends it. A stale room never shows one.
- House climate: a humidity warning is a filled pill that says "high" or "low". The limits are the same as before. The line under the rooms now says "humidity" and "dew point" in words.
- Cameras: the picture runs edge to edge and is bigger, with the camera's name at the bottom left and "Live" at the bottom right, clear of the time stamp a camera puts in the top corner. "Live" is read aloud once. A picture fades in when it arrives. A camera with no picture is a slim line, so it no longer takes a tall empty card. The far view, the camera page, full screen and zoom are unchanged.
- 3D printer: a small drawing of the print fills as it goes, in the color of the filament in use, with the percent as the one big number. A paused print shows a pause mark, and a print that finished with an error shows a red mark, not a check. Temperatures sit on one line and the filament units sit two across, so the card is about a quarter shorter. An idle printer looks as it did.
- Laundry: when a load finishes while the page is open, the check pops once, like ticking a chore. Opening or refreshing the page does not replay it.
- House climate: only the word "shed" marks a room as an unheated one, so a name that merely starts that way still warns.

## [1.73.0] — 2026-12-24

### Changed

- To-dos have a new look. On the wall card, Now leads in bigger words and Soon sits quieter under it. The check is the same one chores use, and it pops once when you tick something.
- The opened to-do page gives Now the wide column with large names, and Soon and Later sit beside it. Add is a filled button. "Recently done" moved to the bottom left, and its button now says "Put back".
- An empty list is drawn instead of gray words. It says what is true ("Nothing for now or soon") and where the rest is.
- A ticked to-do keeps its place for about two seconds, so nothing moves under your finger and a second tap unticks the same item.
- On a phone, a tapped item shows the name box with Save beside it, and Now, Soon and Later on one row.
- A list kept in iCloud Reminders has the same look. A reminder you tick here stays up for five minutes, struck through, so it can be unticked. It takes none of the card's five rows, and if someone opens it again on another screen it shows open here too.

### Fixed

- A done to-do no longer pops again every time the wall refreshes.
- A refresh no longer wipes a name you are typing into an open item, or resets the reminder list you picked.
- A refresh that lands while a finger is on the list waits until it lifts, so the tap is not lost.
- A fast double tap on a to-do sends one save, not two.
- The reminders card counted a ticked reminder as still open. It now counts only what is left, and says "Nothing due today" when later ones remain.
- An item's name box that you have not typed in now takes a newer name from another screen, so Save cannot put the old name back.
- A to-do dragged while another one was still settling after a tick now shows in its new place at once.
- A reminder that was already deleted on another screen no longer stays on this one, struck through, after you tap it.
- On the narrowest phones, Now, Soon, Later and Add stay on one line.

## [1.72.1] — 2026-12-24

### Added

- The Fairy Lights look is back under Christmas, a close-up of a tree that is all warm little lights. A screen that had it picked goes back to it by itself, unless another Christmas look was picked since.

## [1.72.0] — 2026-12-24

### Added

- Family birthdays on the calendar. A birthday set for a person in Settings shows on the home page, the month and the day list every year, with a cake and no age. A birthday one of your calendars already carries is shown once, and only when the event's whole title is that person's birthday: a party, an errand or a relative with a like name never hides the cake. A day the calendars have not sent yet still says "not synced" beside a typed birthday. Switch it off under Settings, What's on the wall.
- Small pictures for holidays and birthdays: a tree, a pumpkin, a cake and seven more. A holiday picture needs the title to be the holiday itself, so "Christmas dinner" stays an ordinary event. A birthday and a holiday on the same day show both. In the month a person's cake is never the picture left out, one holiday on two calendars shows once, and a picture that does not fit is counted in the day's "+N more".
- Tap a day in the month and it opens beside the month, with every event, whose it is, the place and the note. An empty day names the next thing on the calendar. On a phone the tapped day is listed under the month. There each event's time sits above its title, so a long time never runs into it.

### Changed

- The calendar on the home page is one list. Today has its own card: what is over goes small and faint with no line through it, the thing happening now sits on one filled plate with the time it ends, and what is still to come is in the largest type. The next days follow as rows with the date on the left.
- A trip or a stay shows in full once and then as one slim line on the days after.
- The opened month fills the screen. A crowded week is taller and a quiet one shorter, so much less hides behind "+3 more". A month that touches four or six weeks draws four or six.
- The opened calendar starts on the month on a phone too.
- "Now" moves on with the clock every minute, without waiting for the next sync.

### Fixed

- A screen reader now hears "not synced" on a month day the calendars have not sent.
- A failure drawing the opened calendar is reported as its own part and no longer clears a failure of the home page's calendar card.
- On the opened chores page, "Done" and "nothing this day" no longer sit tight under the header for someone with no wallet line.
- The color math behind the "All done" band is written so the repo's own private-data check no longer mistakes it for a map location. Nothing on screen changes.

## [1.71.0] — 2026-12-24

### Added

- Each person's chore card now starts with a ring for today: one piece for each chore, lit in their color as each is ticked. A day with nothing to do shows a dotted ring, so it never looks finished.
- Screen readers hear the count in words ("2 of 5 done") on every card.

### Changed

- All done stands out. The top of the card turns the person's color with a check and "All done", and it sweeps in once when the last chore is ticked. On that color the streak, shields and week go to one ink (black or white, whichever reads), and a week square is told by its shape: solid for done, an empty box for missed, half for part done or saved by a shield.
- The opened chores page puts what is left on top in bigger rows and sinks done chores to the bottom. A row you just ticked stays under your finger for two seconds before it moves, and a second tap still unticks it. The header there carries the ring, streak, week and wallet.
- The check is drawn and pops once when you tick it. It no longer pops or sweeps again every time the card refreshes.
- "covering for" sits under the chore's name on the main card, as it does on the opened page.

### Fixed

- The "+30¢" that floats up from a ticked chore shows again. The refresh after the tap was wiping it before it could be seen.
- "nothing this day" is easier to read on a card with no chores, and a long name is no longer cut short to make room for "All done".
- On the opened Chores page a finished chore no longer moves while someone is touching the screen, so a tap begun just before the move is not lost.
- The opened Chores page stops redrawing itself when a chore waiting to move is deleted on another screen or its person goes away.
- The all-done moment on the opened page still plays when the wall refreshes at the same instant as the last tap.
- A chore that rotates and is also covered for someone away shows whose turn it is after "covering for", not on top of the icon.
- The line through a finished chore can be seen when a person's color is very dark on a dark card.

## [1.70.1] — 2026-12-24

### Fixed

- Today's high is never below the temperature right now, and its low never above it, on the sky and in the week.
- Feels like, today's high and low, and UV are whole numbers. Only the big temperature keeps its tenth.
- A sunny day with a 50% or better chance of rain shows a sun with rain in place of a bare sun.
- UV takes its color from the number shown.

## [1.70.0] — 2026-12-24

### Added

- Chores, to-dos, the calendar and a person's page wear the holiday look when you open them: the same picture behind the page, with the lights or garland across the top. Snow and leaves stay behind the cards, and the glass is less clear than on the main page so names and small words read over any picture. Today's number on the calendar is easier to read at night.

## [1.69.0] — 2026-12-24

### Added

- The weather card now opens with a real picture of the sky outside: clear, partly cloudy, overcast, rain, storm, snow or fog, each at dawn, by day, at dusk and at night.
- Clouds drift with the real wind, and rain and snow lean with it. A storm glows with far lightning now and then, softly, and never under reduced motion.
- The temperature chart shows each coming hour's chance of rain as a blue bar, shades the night and marks sunrise and sunset.
- Each of the five days shows its chance of rain when it is 20% or more.
- A weather alert that is in force shows as a pill in the sky and goes the minute it ends.
- Wind joins the readings, with a gust when it is really gusting.

### Changed

- The temperature is bigger and readable from across the room over every sky, in all five themes.
- UV, air quality, humidity and dew point are plain numbers in one row in place of the three rings.
- Chart labels no longer sit on the line or the bars.
- On a phone the weather card is its own design: a taller sky, a bigger temperature, and the week as rows with a range bar.
- The sky pictures are checked for changes each time they are asked for, so a redone picture shows up without a release.
- An old forecast is no longer shown as current: when the weather feed could not refresh it, the rain bars and daily rain chances are left off, and Today only shows a chance the feed marks as today's.
- A sky picture that fails to load is tried again a minute later.
- Wind in km/h, m/s or knots now moves the clouds and the gust word correctly.

## [1.68.0] — 2026-12-23

### Changed

- All chores puts everyone side by side on a wall or laptop, one column per person, so the whole family fits with far less scrolling. Phones keep the one long list.
- While editing chores, "personal goal" and whose week it is sit under the chore, so a short name like "Dishes" no longer breaks in two.

## [1.67.0] — 2026-12-23

### Added

- The whole wall dresses up on a birthday: six party pictures to choose from, a string of flags, balloons floating up, a balloon by the person's name, and a greeting that can say how old they are. It is back to normal at midnight.
- Each person can have a birthday, in Settings under People and chores. The year is optional.

### Fixed

- A birthday on the calendar written loosely ("Ava birthday") now counts for people on the hub.
- Opening People and chores in Settings always asks the hub for the latest list, so a screen left open for days no longer shows an old one.

## [1.66.0] — 2026-12-23

### Added

- Tap a name on the chores to open that person big: today's chores, their streak and week, shields, wallet and every badge, on the whole screen. Ticking a chore is still one tap, there and on the home screen.
- That screen shows a note when the hub can't be reached, so old chores and streaks never look current.

### Changed

- The phone's bottom tabs have simple line icons that take the tab's own color.

## [1.65.0] — 2026-12-23

### Fixed

- Pinch to zoom now works on a full-screen camera on the wall. Firefox keeps a touch on a video that shows its own controls to itself, so the hub never saw the fingers land. The picture now has its own touch layer there; the control bar at the bottom still works as before. The iPhone gets the same touch layer, so its own video controls cannot take the pinch, and a tap on the picture starts a video that is not playing.
- Scrolling the main page is smoother with a season showing. The glass behind every card and title is now painted from one ready-made picture instead of being mixed again for each one, which was most of the work in every frame.
- While you scroll, the snow, lights, creatures and laundry drum hold still, and carry on from the same spot when you stop. They rest at night as before.

## [1.64.0] — 2026-12-23

### Changed

- One tap per section: the title itself (Calendar, Chores, To-Do, Cameras, Weather, House Climate, Fleet) opens the full view, and the second button beside it is gone. A small arrow marks the titles that open. On the far view a tap on a title still only wakes the screen.

## [1.63.2] — 2026-12-23

### Fixed

- The live picture in Settings, Look is the right size from the moment it shows, on a slow screen too.

## [1.63.1] — 2026-12-23

### Changed

- On the wall the washer and dryer are a little smaller and each room's humidity sits beside its temperature, so the whole House Climate card fits on a 1080 screen, even with a season's lights up. Phones keep the full size.

## [1.63.0] — 2026-12-23

### Added

- Settings, Look has a live picture of the wall. Tap a theme, a color, a column style or a season's photo and it shows at once on your own cards, before you leave Settings. On a phone it is a picture of your phone. The cameras in it are stills.

### Changed

- The season pictures in Settings open with a Choose pictures button, under a line that says which look is showing and why.

## [1.62.0] — 2026-12-23

### Added

- Three new column styles in Settings, Look. Spotlight puts the chores in a tray of their own, in your accent color. Sheets turns each column into one calm sheet. Banners gives every title a band of color, and a phone can pick it too, under Title style.
- Two new accent colors, Orchid (a pink) and Slate (a quiet gray).
- A Day and night theme. The screen is Light while the sun is up and Gray after it sets, by your own sunrise and sunset.

### Changed

- The Blue theme is a real navy now. It used to look almost the same as Gray.
- The washer and dryer's running ring is always blue, so it never looks like done or like a warning.
- Green and Cyan are a little deeper on Soft, and Amber on Light and Soft, so they show up on pale cards.
- The accent dots in Settings are the real colors, and the column style pictures look like small walls.

## [1.61.0] — 2026-12-22

### Added

- Birthdays from the family calendar: "Happy birthday, Ava" beside the clock and on the far view, with a cake and balloons, on the day of an all-day event like "Ava's birthday". On a full wall the cake peeks up from the bottom edge. A title that is not plainly a birthday stays quiet.
- A small piece for each season (pumpkins, presents, party hats, tulips, a basket of eggs) stands in the empty space under a short column.

### Fixed

- Thanksgiving Day's pie peeks up from the bottom edge when every column is full, instead of staying away.

## [1.60.0] — 2026-12-22

### Added

- Four more Christmas looks: Santa's Lantern, Reindeer, Santa's Workshop and Christmas Market.

### Changed

- Santa and the Moon, Christmas Morning, Santa's Sleigh and Snow Globe have new pictures, with the part you want to see where the cards don't cover it. Santa crosses the moon in the open space on the left.

### Removed

- Six dull Christmas photos: Glowing Cabin, Cabin Window, Fireside, Fairy Lights, Woodsmoke and Pink Dawn. A screen that kept one follows the calendar again.

## [1.59.0] — 2026-12-22

### Added

- Special days. On Halloween night, from 5 pm, more bats fly, the lights breathe slowly and the spider visits more often. On Thanksgiving Day a pie steams in the empty space under the shortest column and the light turns warmer. The first day of fall brings a few more leaves.

## [1.58.0] — 2026-12-22

### Added

- Eleven new Halloween looks, led by Pumpkin Porch, with fog along the ground and a pair of eyes that blinks now and then.
- Six new Thanksgiving looks, led by a candlelit Harvest Table, with a garland of wheat, pumpkins and cranberries.
- Three new fall looks (Lake Cabin, Apple Orchard, Reading Nook), a garland of maple leaves, and a gust of wind every ten minutes.

### Changed

- Fall glows gold on the dark themes instead of brown, Halloween keeps its dusk on the light ones, and Thanksgiving has its own cranberry and brass.
- Wheat Stacks moved from fall to Thanksgiving. If you had it kept on, it stays on.

### Removed

- Four looks that turned to mud behind the cards: Golden Light, Sunny Autumn Day, Cranberry Harvest and Vine Rows. A screen that kept one of them on follows the calendar again.

## [1.57.1] — 2026-12-22

### Fixed

- After sunset the seasonal pictures keep their deep night skies. The evening light used to lie over them as a flat orange film that turned dark skies brown; now it only warms what is lit, and the cool morning light works the same way.

## [1.57.0] — 2026-12-22

### Added

- Summer, June through August. Ten new looks with warm globe lights, a yellow finch that drops by, dandelion seeds over the fields, and fireflies behind the cards, from evening on a daylight picture and all day on a dusk one.
- Fourth of July, July 1 to 5. Five looks with red, white and blue lights, fireflies, and a soft firework in the sky about once a minute.

## [1.56.1] — 2026-12-22

### Fixed

- Small gray words (days, "Humidity", "in 2 days") are easy to read over every seasonal picture, in all five themes, on the wall and on phones.
- The Lines column style no longer pushes the cameras down the wall, and its lines are easier to see.
- The Panels column style no longer makes the chores narrower, lets a seasonal picture show through, and stays off phones.
- The hanging lights, icicles, hearts, blossoms and eggs stop above the buttons under them, on the wall and on phones.

## [1.56.0] — 2026-12-22

### Added

- Four Easter looks, from Thursday to Easter Sunday, on the right days every year: Bunny Garden, Egg Meadow, Porch Basket and Egg Tree. A string of painted eggs hangs under the top bar, petals drift between the cards, and a small rabbit pops up a few times a day. Settings shows the dates for the year.

## [1.55.0] — 2026-12-22

### Added

- Seasonal looks follow the day. The picture is cool and bright around sunrise and warm after sunset, changing too slowly to notice, and its lamps and fire glow a little stronger in the evening.
- Seasonal looks follow the real weather, one thing at a time: real snow thickens the snow, real rain replaces the falling leaves or petals, and a windy day leans whatever is falling.
- The weather card says its reading is old when the weather feed itself has stopped updating for half an hour.

## [1.54.0] — 2026-12-22

### Added

- With a seasonal look on, the cards fade for a few seconds twice an hour while nobody is near, so the whole picture shows. A touch brings them right back and still does its job. Never at night, or while something needs you (a finished load, an event close by, a calendar that stopped updating), and each screen can turn it off under Settings, Screen.

## [1.53.1] — 2026-12-22

### Changed

- The demo's camera pictures show an ordinary, well kept family home (a deck and a swing set, a driveway on a leafy street) in place of the lake house, and every README picture is rebuilt with them.

## [1.53.0] — 2026-12-22

### Added

- Spring has its own looks from March 1 to May 31. Nine to pick from, from a blossom lane and two sleepy lambs to tulip fields, a robin's nest, a rainbow, a rainy window and lanterns under cherry trees at night. A blossom branch lies under the top bar, petals drift between the cards, and a robin drops by a few times a day.

## [1.52.0] — 2026-12-22

### Added

- Valentine's Day has its own look on February 14, and winter comes back the next day. Pick from Pink Lake, Rose Window and Paper Hearts in Settings, or keep one up all year. A garland of felt hearts hangs under the top bar and a few paper hearts drift down between the cards.

## [1.51.1] — 2026-12-22

### Changed

- The line at the top shows one total ("6 left to do", or "4 chores left" when they are all chores), then each name with its own count after it. Two totals in circles beside each person's circle read as random numbers.
- The README pictures are rebuilt with it.

## [1.51.0] — 2026-12-22

### Added

- Winter looks hang icicles under the top bar, and one drips now and then when it is above freezing outside.
- A red cardinal hops up on a card's top edge for a minute, four times a day, on winter looks. It keeps off the cameras and off the words.
- On winter looks the frost in the cards' lower corners grows overnight and melts by noon, and every few minutes the snow leans in a breath of wind.
- On every look with a strand of lights, one bulb glints about once a minute.

## [1.50.0] — 2026-12-22

### Added

- A New Year's look, Party Table, with lit sparklers and gold party hats by a midnight window.
- Three winter looks that are not more blue snow. Bluebird Morning has a red cardinal on the fence, Frosted Window has cocoa and a candle with the snow kept outside, and Pond Sunset has rose light on the ice.

## [1.49.0] — 2026-12-22

### Added

- The clock counts the sleeps until Christmas from December 1, and says Merry Christmas on the day. It shows with any Christmas look.
- Santa's sleigh crosses under the top bar at 6 and 8 in the evening through December 23, and every half hour from 5pm on Christmas Eve. It passes above the cards, and does not fly on a dimmed screen, over a phone's Cameras tab, or for anyone who asks for less motion.

## [1.48.1] — 2026-12-22

### Changed

- New pictures on the GitHub page. The hub sits on a kitchen counter dressed for each holiday, with a calendar and weather to match, and the first picture fades through the seasons.
- The demo's cameras look out from a nicer made-up house, and Mailbox is now Front Walk.
- The script that takes these pictures stops if a photo, a card or any data on the page failed to load.

## [1.48.0] — 2026-12-22

### Added

- New Year's counts down. The last minute of December 31 lights up the whole screen in bulbs, then come fireworks, confetti and "Happy New Year". A tap closes it. On the wall, a camera or calendar left open goes home first. The greeting stays in the Right now line until 4am, with a button to see the fireworks again.
- A soft firework goes off in the picture's sky about once a minute while a New Year's look is up. It stays behind the cards, and its light shines faintly across them.

## [1.47.0] — 2026-12-22

### Changed

- The far view keeps the season. The lights stay along the top of the screen, the clock card is clearer so more of the picture shows, and snow, leaves and confetti fall behind the clock instead of over it. Its small words are stronger and a warning gets a solid background, so both read on every picture.

## [1.46.2] — 2026-12-22

### Fixed

- Season decorations stay off the words. Settled leaves no longer cover "in 3 days" or "Wallet", the frost is lighter behind each card's name, the cobweb on a chores card is smaller, and no leaf falls down the chores column.
- Halloween's spiders stay off the camera pictures, legs and all, and the one on a thread never swings in front of one. If a camera opens behind it, it leaves.
- Thanksgiving's geese fly bigger and lower, behind the cards, instead of across the calendar.
- The Pumpkin Patch picture is cropped to remove a signature in its corner.

## [1.46.1] — 2026-12-22

### Fixed

- You can zoom in on a full screen camera again. Pinch or double tap to zoom,
  drag to look around, and tap Full view to go back. It works on the wall too,
  even with the browser's own pinch zoom turned off.

## [1.46.0] — 2026-12-21

### Added

- Far view. After two minutes without a touch, the clock, next event, weather,
  laundry and the first two cameras get big enough to read across the room.
  Chores stay where they are and one tap still checks one off. Off to start,
  with a switch for each screen under Settings, Screen.
- The far view names tomorrow's first event once today is over, and shows the
  day's high and low.
- The far view says when the calendar may be old or part of the screen is
  stuck, and gives the full page back if it cannot be drawn.
- When the far view cannot be drawn, the line at the top of the page says so.

## [1.45.0] — 2026-12-21

### Changed

- Settings is one clean page. The gear opens it. Groups are on the left (a
  list first on a phone) and each says whether it changes only this screen or
  the whole family. Every setting has one plain line and saves right away.
- People, the parent PIN, dimming and calendars each have their own group, and
  a health page shows what the hub is connected to.
- With a parent PIN set, turning a card off, deleting a person and signing out
  of iCloud ask for it. Turning a card back on never does.
- A payout that is refused says what the wallet holds now, and a time or a
  button the hub refused goes back to how it was.
- Settings keeps up with other screens. A wallet change sends only what
  changed, so it can no longer undo one made on a phone at the same time.
- A hub that answers too slowly is reported as "may or may not have saved",
  and replacing the iCloud account asks for the parent PIN when one is set.
- A half-typed bonus stays with its own bonus, even when another screen adds or
  removes one at the same moment.

## [1.44.0] — 2026-12-21

### Changed

- A person with every chore done stands out. Their card gets a ring and a soft
  glow in their own color, and in the evening the "All 9 done" line is a bold
  banner with a filled check.
- The flash when the last chore is ticked is in that person's color and settles
  into the ring.

## [1.43.0] — 2026-12-21

### Changed

- The wall gives the cameras and the washer and dryer more room, and the
  calendar and to-dos less. Chores keep their width.
- The wall's calendar scrolls inside its own box, so the to-dos under it are
  always on the screen. A button names the days still below, and after a minute
  it goes back to today.
- The calendar box resizes itself as the to-dos grow and shrink, and opens up
  when every day fits.
- The to-do card shows Now and Soon, and says how many wait under Later.
- Laundry sits right under the weather, above the house climate.
- The chores left at the top stand out, with the number in a circle and each
  person's own count in their color.

## [1.42.0] — 2026-12-21

### Fixed

- Names, money and other colored words are deeper in the Light and Soft themes,
  so they can be read.
- When the hub can't be reached, the line at the top says since when. A page
  that never loaded says it can't reach the hub instead of staying blank.
- Buttons and calendar rows on a phone are at least 44px tall.
- A month with six weeks fits on the wall.
- With no family set up yet, the All chores button the message points to is there.
- Tab labels no longer nearly touch on the narrowest phones.

## [1.41.0] — 2026-12-21

### Changed

- The line at the top counts personal goals still open too, such as "2 chores,
  1 goal left". "All done" now means the goals are done as well. Streaks and pay
  work as before.
- On a phone a long title in that line wraps to a second line instead of being
  cut short.

## [1.40.0] — 2026-12-21

### Added

- Evening view. After 5pm, finished chores and events fold into one line, open
  chores come first, and tomorrow is highlighted once today is over. A switch
  in Settings turns it off.

### Fixed

- A Google or shared-link calendar that has stopped syncing now says so, even
  when iCloud is healthy. It used to go quiet behind the working one.
- On a phone the trip banner is back at the top of the Chores tab. Since 1.39.0
  it dropped below every card and stretched.
- On a phone with a holiday look, "Our 2026 in review" is readable over the
  picture.

## [1.39.0] — 2026-12-21

### Added

- A "right now" line at the top of the wall, and above the chores on a phone. It names what matters this minute: an event about to start, a finished load, a washer or printer that needs a look, and the chores still open after 4pm. A tap goes to it, and when nothing needs you it is not there. The switch is under Settings, Features.

## [1.38.1] — 2026-12-21

### Fixed

- A finished chore whose name takes two lines is crossed out on both lines. The strike used to run between them.
- The printer card shows the whole "done at" and time left line, on two lines when it needs them.
- A short tag such as "↻ Ruby" stays on one line beside the chore.
- 100% humidity no longer touches its ring.

## [1.38.0] — 2026-12-21

### Changed

- The wall is easier to read from across the room. The clock is twice the size, no label is smaller than 12px (most were 9 to 11), the gray text is darker on light themes and lighter on dark ones, and everything uses one typeface.
- When the washer and dryer are both idle, or the printer is, their cards shrink to a line or two on the wall so the column is shorter. They open back up the moment something starts. Phones keep the full laundry card.
- On a phone the clock and the tab names are larger too.

## [1.37.0] — 2026-12-21

### Added

- Winter look, January 3 to the end of February. When New Year's comes down the wall changes to a moonlit snowy forest, with snow falling and frost on the cards and no holiday lights. Seven more scenes are in Settings under Seasonal looks, with northern lights, blue dusk, a cozy cabin, a frozen waterfall, starry ice, a birch lane and mountains at sunrise.

## [1.36.0] — 2026-12-21

### Added

- Year in review. From December 15 to January 2 a button on the wall and on phones opens a few pages about the family's year, with the chores done together, the busiest day, the biggest month, the laundry, and a page for each person with their total, best streak and top three chores. It never opens by itself, nobody is ranked, and it has its own switch in Settings.

## [1.35.0] — 2026-12-21

### Added

- Choose what happens after the last streak bonus. The count keeps going, as before, or turn on Start over after the last step under Streak bonus in Settings and the day after 100 says 1. The money, shields and badges stay either way.

### Changed

- The streak badge is now one small gold seal in place of the 🔥, instead of a row under the name, so the card stays as short as before. Tap it to see every badge.

### Fixed

- The seven little squares on a card no longer run off the edge next to a long name and a long streak.

## [1.34.0] — 2026-12-21

### Added

- Streak badges. Reach a streak bonus and a gold seal with the number goes under your name on the wall and on phones. It stays for good, even if the streak breaks, and each new one joins the row. Reach the same one again and it says ×2.

## [1.33.0] — 2026-12-21

### Added

- New Year's look, December 27 to January 2. Fireworks over a snowy mountain village, a harbor, a castle, a city and four more, with gold lights under the top bar, glitter on the cards and foil confetti drifting down. Pick one under All settings, Seasonal looks.

### Changed

- The Christmas look now ends on December 26, when New Year's takes over. Tap any Christmas look to keep it longer.

## [1.32.0] — 2026-12-21

### Added

- A streak bonus now takes over the whole screen: bulbs spell the number and light one at a time in your color, then your name and the money land with fireworks. Every phone plays it once too, in a layout of its own, and people on streak only get it at the same milestones.
- A wall that is dim saves the celebration for the next touch, and the card stays gold through the next day with a button to play it again.
- In the last week before a bonus, the card counts down the days and glows a little more each day.

## [1.31.2] — 2026-12-18

### Changed

- The camera services' versions can now be set from the box's `.env` (`GO2RTC_IMAGE`, `WYZE_BRIDGE_IMAGE`), so a nightly updater can move them forward and a redeploy keeps the version it set.

## [1.31.1] — 2026-12-11

### Fixed

- Paging the chores day view forward or back now shows which rows are personal goals and what each chore pays, like today's card. A past day shows what its chores paid; a future day shows each child's pay at today's rate.
- If a day's pay can't be worked out (or the wallet setting can't be read), that child's card says "Pay and goal tags unavailable right now" instead of looking unpaid.

## [1.31.0] — 2026-12-11

### Added

- Chore wallet: tap the wallet on someone's card to mark them paid, without going into Settings. It shows what the money is for, and Paid still asks for the parent PIN.
- Chore wallet: if a wallet changes while the Pay box is open (a chore ticked on another screen), Paid pays nothing and shows the new amount, so you never mark paid money you didn't hand over.
- Chore wallet: a Paid that lost its reply on flaky wifi now says the wallet is already paid when you look again.

## [1.30.1] — 2026-12-11

### Fixed

- Chore wallet: changing a chore that is already done today to a personal goal now takes effect right away, and its money comes off today. Changing a done personal goal to a house chore pays for it today. If Paid was tapped after the chore was done, it stays as it was until tomorrow, so money already paid out never changes.
- Chore wallet: when a chore someone covered is changed between a house chore and a personal goal, its pay stays with the person who did it.

## [1.30.0] — 2026-12-07

### Added

- Chore wallet: the day after a shield saves someone's streak, their card asks whether to keep the save. Tap Keep it, or Give it back to start over at 0 and keep the shield for a longer streak. Give it back can be undone until midnight. The Shields tip and the help page say so.

### Fixed

- A shield is no longer used up on a streak of 0 days. There is nothing to save, so the shield stays for the next time.
- If a streak bonus is paid on a saved streak, the shield can't be given back that day, so nobody keeps both. If the wall can't read the saved answers, the card says the wallet is unavailable instead of showing the wrong streak.

## [1.29.0] — 2026-12-04

### Added

- Chore wallet: everyone starts with one free shield, so their first missed day doesn't end the streak. It's a one-time gift; after it's used, shields are earned the usual way. Someone added later gets theirs the first day the wall shows them. The Shields tip, the Settings line and the help page say so.
- If saving someone's free shield ever fails, the wall still shows every wallet and tries again on its next refresh.

## [1.28.2] — 2026-12-03

### Changed

- Behind the scenes: each change now writes its own release note in a separate file, and a release checks those notes before it starts, so two changes in progress no longer clash over the release notes. Nothing changes on the wall.

## [1.28.1] — 2026-11-27

### Changed

- Settings, Seasonal looks: each season now folds under its own heading, so the list no longer runs to dozens of pictures. Tap a heading to open or close it. The season showing now starts open, and so does the season holding a look picked for every day; the rest start folded. A folded heading still says which look that season uses and how many looks are inside, and a season stays open or folded the way you left it when Settings repaints. On a phone the heading stacks the dates under the name and the pictures go two across at a shorter height.

## [1.28.0] — 2026-11-27

### Added

- Chore wallet: an **Earns money** switch for each person, under Wallets in the Chore wallet card. It is on for everyone by default, so nothing changes until a parent turns it off, and changing it asks for the parent PIN like amounts and payouts. Off is streak only. The person's card shows the streak count (with no goal after it) and shields, but no wallet, no amounts on their chores (even one ticked while still earning) and no bonus progress. Their chores add no money, no streak bonus is paid, more per chore on a streak is skipped, and they are left out of the projected cost and the wallet summary.
- The streak keeps counting exactly as before, with shields and the fix-yesterday rule.
- Switching never rewrites past money. Each served chore row is frozen with whether it earned (`occurrence_log.earning`), so a chore done while earning keeps its pay after the switch goes off, and money already in the wallet stays in Settings, with Paid, until it is paid. Turned back on, chores from then pay, and a streak bonus the run passed while off is never paid. Switching off first pays a streak bonus already reached while earning, even if no screen refreshed in between. The switch re-prices today at once, so a tap just after it lands at the new rate. If today can't be re-priced right then, the switch is still saved and the answer carries `repriced: false`, so Settings says so instead of claiming success. New route `PUT /api/rewards/people/{id}/earns`; `/api/rewards` and the hub's reward block gain `earns`. An upgrade adds `people.earns` and `occurrence_log.earning`, both 1, so every existing person keeps earning.

## [1.27.0] — 2026-11-27

### Added

- Every setting in Settings has a small ⓘ beside its name. Tapping it opens a short plain explanation right under the label, often with an example ("At 40¢ a chore, 3 chores is $1.20 that day"), and pushes the rest down. One is open at a time, and a second tap closes it. It works by finger, on the wall's touchscreen and by keyboard, and each button reads "What is ...?" to a screen reader. The words for all of them live in one list in common.js, and a test fails any setting label drawn without one.
- The Backups card's password area has its own tips: one for the Backup password row, and one each for setting and changing the password.
- The tip words were checked against what the hub really does (shields, the climate colors, the iCloud switch, backups), and none of them points at where something sits on the page. A test fails a label whose tip is missing from the list, and a tip no label uses.

## [1.26.1] — 2026-11-27

### Fixed

- Settings on a phone. The Home button is a small round icon beside the section strip instead of overlapping it, the section buttons are smaller sentence-case chips (about three and a half fit on a phone, with a soft fade and a half-cut chip to show the strip scrolls, and they snap as you swipe), and the strip scrolls the lit section into view on open and whenever it changes. The Backups card now says plainly when a backup password is set and on what day, lists the files locked into the latest settings copy, and keeps the change form behind a Change password button. Saving a password shows the set state at once. `/api/backups` gains `password_set_at`.

## [1.26.0] — 2026-11-27

### Added

- Dim hours are a household setting. Settings, under Display, sets when every wall and phone dims (10pm to 6am by default, the same as before), or turns the time-of-day dim off. A window can cross midnight or sit inside one day. The times are kept while Off, so On brings them back.
- Dim when nobody is home. On a hub with Home Assistant, a new switch under Features & integrations (off until turned on) dims the wall while nobody is home. The hub asks Home Assistant once a minute, using `zone.home` (how many people are home) or a `presence.people` list in config.json. If Home Assistant can't be read the wall stays bright and the switch says so. `/api/hub` carries the answer as `dim.away`, and `/health/full` reports it while the switch is on.
- Dim when nobody is home is careful about saying the house is empty. It dims only on the second nobody-home answer in a row. A zero from `zone.home` counts only when every person in Home Assistant reads as somewhere real, so a Home Assistant restart (trackers still unknown) leaves the wall bright. If the hub's own watcher stops, Settings says the hub stopped checking instead of blaming Home Assistant. A `presence` block with no Home Assistant to ask is logged at startup.
- A wall that can't reach the hub stops trusting a nobody-home answer after 210 seconds and comes back up, while the dim hours keep running from its own clock. Picking a dim time now updates the line under it right away, and a time the hub refuses goes back to the saved one.
- How it works, under How the screen behaves, now says this hub's own dim hours and whether the wall dims while nobody is home. Phones never dim for an empty house, only for the dim hours.

### Changed

- The README names every Settings section, and new tests fail when the GitHub page falls out of date: an integration or Settings section it does not mention, a picture link that is dead or orphaned, or gallery pictures more than 40 UI changes old.

## [1.25.0] — 2026-11-27

### Added

- A monthly restore test proves the newest backup really restores. It copies the newest database backup to a private temp folder, opens it read-only, checks it is sound, has the tables a hub needs and holds about as many people, chores, chore history and wallet rows as the live hub (a copy far behind fails as old or cut short). With a backup password set, it also opens the newest settings backup in memory with the stored key and checks it holds the files the last backup saved. Nothing in the live database or the backup folder is touched.
- The hourly backup runs the restore test once a month, right after its copy (the first one a day after the first good backup, and a failed test again each day until it passes). Test restore now runs it on demand and shares the backup lock. A failed test is logged once with the reason and never touches the wall's backup warning. `/health/full` notes the last result. A restore test that hangs on a stuck NAS is reported as a stuck run, like a backup.
- The Backups card shows "Last restore test passed" with its date, or that it failed and why in plain words, and has a Test restore now button. How it works mentions the monthly check.
- The restore test records whether it checked the settings files, and why not (no backup password, an unusable key, no settings backup yet), so a database-only pass never reads as a full one. A test that could not run at all is still saved as failed, so it retries in a day and shows on the card. A temp copy that cannot be removed is named in the log, a crash keeps its traceback, and no pass in 35 days while backups run is flagged as overdue on the card and in `/health/full`.
- The Backups card says "Database restored on <date>. Settings weren't checked" with the reason when the restore test skipped the settings files, and warns when no restore test has passed in over 35 days.

## [1.24.0] — 2026-11-27

### Added

- Chore wallet summary. Settings shows, under each wallet, what came in since the last payout (or since the wallet started): how many chores, the money from them, any streak bonus, the total and the current streak, for example "Since Nov 26: 12 chores, $3.60. Streak 47 days." The total is always the wallet balance. Tapping Paid starts it over by itself, and the message after Paid says what was paid for.
- `/api/rewards` gives each wallet a `summary` (since, chores, chore and bonus money, total, streak), and a payout's answer carries the summary it paid for. A payout now keeps the chore count it paid (`ledger.chores_n`).
- The Chore wallet card in Settings shows that summary on its own line under each wallet, and the message after Paid reads like "Paid $3.60 for 12 chores since Nov 26."
- The wallet summary says "Streak unavailable" when the streak could not be read, leaves out a number it did not get instead of showing $0.00, and for a payout made before this release its chore count follows the money (a chore unticked after it counts as taken back, a paid chore ticked again does not count twice).

## [1.23.0] — 2026-11-27

### Added

- The hub backs itself up. Every hour it copies the database into a backup folder (`./backups` by default, or any folder you set with `BACKUP_DIR`, such as a NAS share the box has mounted), checked and kept in hourly, daily, weekly and monthly copies like the box backup script. With a backup password set in Settings, it also saves the settings files (`config.json`, `.env`, the PIN key, the Wyze and Google sign-ins), locked with that password. `python -m family_hub.backups restore-settings` puts them back.
- Settings has a Backups card: where the copies go, when the last good one was made, how many are kept, the last failure in plain words, a Back up now button, and the backup password. How it works says where to find it.
- A Backups switch under Features & integrations turns the hourly backup off. The wall's backup warning covers it: each good copy updates the same backup record the box script writes.
- A dropped NAS share is caught: the first good copy leaves a marker file in the backup folder, and a folder without it is refused with "Is the NAS mounted?" on the card, while the wall's backup warning goes stale on time. Use this folder (with the parent PIN when one is set) accepts a deliberate move. A run stuck for over 20 minutes, a skipped hourly run and a settings file that went missing since the last copy are all reported instead of passing quietly, and `/health/full` notes the job.
- `.env` must exist for `docker compose up` (the quick start creates it): it is mounted read-only on its own for the settings backup, never turned into a folder when missing.

## [1.22.0] — 2026-11-27

### Changed

- The parent PIN is optional. The chore wallet turns on and runs without one, and then nothing asks for a PIN. Settings shows a Parent PIN row to set one, or to remove it (which needs the PIN). With no PIN, anyone at the wall can also set one; a PIN nobody knows is cleared on the box (see docs/backup-and-restore.md).

## [1.21.3] — 2026-11-27

### Security

- The parent PIN can no longer be guessed from a stolen copy of the database. Its hash now mixes in a secret key kept in its own file beside the database (`data/pin.key`) and uses scrypt. A PIN saved the old way keeps working and is upgraded the next time it is entered. If the key file is lost or damaged (a restore onto a new box), the wall and Settings say so instead of asking for the PIN again, the box log says it once, and `python -m family_hub.parent_pin --clear` on the box lets a parent set a new PIN.

## [1.21.2] — 2026-11-26

### Fixed

- Chore wallet: a chore already done keeps its pay. If its owner comes back from a trip the same day, the pay stays with whoever did it (the streak still counts it for the owner), and a rate change or retag after a payout no longer reprices chores that were already paid. The other person's card shows no pay for that chore, and chores done while the wallet was switched off are priced when it comes back on.

## [1.21.1] — 2026-11-26

### Fixed

- The README gallery test skips on a staged deploy tree, where the house overlay's README replaces the engine's, so the deploy runs again.

## [1.21.0] — 2026-11-26

### Added

- The README opens on the wall shown on a kitchen all-in-one, with a strip of pictures to tap through: Blue, Light, Christmas, Halloween, Thanksgiving and phone. One script, `art/make_gallery.py`, rebuilds all of them (and `docs/hub.png` and `docs/phone.png`) from the demo, so they stay current when the app changes.
- `art/` keeps the recipe (prompt and seed) of every made picture, the owner's kitchen scenes, and the requirements and lessons for making more.

### Changed

- Demo mode's wall camera card leads with the driveway. The front-door picture, which looked out from inside the door, is gone.

### Fixed

- The README now mentions the Christmas looks.

## [1.20.0] — 2026-11-26

### Added

- Demo mode shows realistic (made-up) camera pictures in the camera tiles instead of color blocks, so the demo and the README screenshot look like a real wall.

## [1.19.0] — 2026-11-26

### Added

- Twelve festive Christmas looks for the wall, picked by the owner: Santa and the Moon (the new Christmas default), North Pole, Christmas Morning, Stockings, Main Street, Gingerbread House, Santa's Sleigh, Ornament, Snow Globe, Toy Train, Lit-Up House and Cabin on Christmas Eve. They are AI-made pictures (FLUX.2, Apache 2.0) and are credited that way; lit windows, fires and tree lights glow in place, and the eight earlier Christmas looks are unchanged.

## [1.18.0] — 2026-11-26

### Added

- Settings has a menu: a row of section buttons (Display, Looks, This screen, Features, Chore wallet, How it works) stays at the top while you scroll, jumps to a section with one tap, and lights the section you are in, even after Settings refreshes while open. On a phone it scrolls sideways.

## [1.17.2] — 2026-11-26

### Changed

- Chore wallet: a PIN pause now holds only on the screen that was guessing (the kitchen wall), never on a parent's own phone, and moving a chore that was done and paid today to someone else needs the parent PIN.
- Chore wallet: nobody gets free streak days. A streak starts on a person's first day with house chores, so someone added later, someone with only personal goals, or a parent on the wall never builds one from empty days, and days someone is switched off count like away days. A day older than the fix window ticked on an iPhone reminder is no longer recorded (fix it on the wall with the PIN), deleting someone who is still owed money needs the PIN, and other days in the chores browser no longer show the old streak count.

## [1.17.1] — 2026-11-26

### Changed

- Chore wallet: wrong PIN guesses now pause PIN checks for 30 seconds instead of 5 minutes (each further wrong guess pauses again), so guessing stays slow but nobody can keep a parent out for long. Deleting, turning off or making one-time a chore that was already done and paid today needs the parent PIN. The "How it works" wallet topic uses this wall's own amounts, bonus, shields and cutoff, and says so plainly when the wallet is off or its numbers can't be read instead of showing made-up defaults. The "Every chore" list in edit mode tags personal goals, so the paid chores are easy to pick out.

## [1.17.0] — 2026-11-26

### Added

- The chore wallet (in progress): each chore can be a house chore or a personal goal, and every day's chore record now keeps what each chore paid, so changing amounts later never rewrites the past. Streaks for the wallet count calendar days, a missed day can use up a shield instead of ending the run, and the streak reward can be a bonus at set days, higher pay per chore, or both. A parent PIN guards the money settings; five wrong tries lock it for five minutes. Each child's wallet adds up what their chores paid and their streak bonuses, less what has been paid out, and a bonus is never paid twice. Once the wallet is on, yesterday can be fixed until 9:00 in the morning, and older days need the parent PIN. Turning the wallet on keeps each child's current streak. The demo wall shows it on (demo PIN 1234). On the wall, each card shows the streak toward the next goal with its shields, what each chore pays, and the wallet; a tick floats up what it earned, and a streak bonus gets a bigger celebration. The chore form asks whether a chore is a house chore or a personal goal. Settings has a Chore wallet card: set the parent PIN, turn the wallet on, change the amounts and see the projected cost per week, month and year before saving, and mark each wallet Paid with its history kept. "How it works" explains it. Bonuses read in whole dollars ("$100"), big amounts get commas, and Enter in the PIN box works like OK. Once the wallet is on, switching it off or changing away dates on old days also needs the PIN; turning it on after today's chores are done no longer counts today twice; new shield or bonus settings never rewrite days already behind a run or pay a bonus already passed; a double tap on Paid pays once; and a card says "Wallet unavailable" instead of quietly hiding the wallet when something goes wrong.

### Changed

- Comments and test wording now name the climate service generically. No behavior change.

## [1.16.0] — 2026-11-24

### Added

- A "How it works" guide in Settings: one tap-to-open topic per feature, in plain words (chores and streaks, trips, changing chores and people, to-dos, calendar, cameras, weather and climate, laundry, the printer and server cards, using it on a phone, how the screen behaves, and backups). A topic only shows when its feature is on. A card that reports its own health (laundry, Google calendar, iCloud) says when it is not connecting, the to-do topic says whether an iCloud list is view-only, and the backup topic starts with when the last backup ran, or says plainly when something looks wrong. It updates as things change without stealing a tap, and says so if the hub can't be reached. The gear menu has a "How it works" link that opens it.

### Changed

- Settings now waits five minutes, not a minute and a half, before the screen goes back to the main page on its own, so there is time to read the guide.

## [1.15.0] — 2026-11-24

### Added

- Out-of-town mode is now one tap away: a ✈ Trip button on the Chores card (on the wall and the phone's Chores tab). Pick who's going, the day you leave and the day chores resume, and an optional backup for anyone staying home. Chores pause for the trip and come back on their own that day.
- While a trip is on, a banner on the Chores card shows who's away and the day chores resume, with Back early and Edit. A trip can be planned ahead, and a planned trip shows with Edit and Cancel trip.

### Changed

- "Pause everyone" in the People editor is replaced by "Plan a trip", which opens the same trip sheet.
- On a phone, the buttons in each card's header (All chores, Month view and the rest) are now a full thumb-sized 44px tall.

### Fixed

- A trip planned for a later date can now be cancelled from the wall; the old "I'm back" button refused it with an error.
- A planned trip no longer shows under "Away now" before it starts; it's listed under "Planned".
- A dated trip counts as away everywhere, so "Going away" can't stack a second period on top of it and nobody on a trip is offered as a backup.
- A backup is always checked against the days they cover: moving an away period's dates onto the backup's own trip is refused instead of quietly pausing the chores they were covering.

## [1.14.2] — 2026-11-22

### Fixed

- The wall no longer reloads onto the browser's error page while the hub is down. The Refresh button, the reload after a deploy and the phone's self-heal now check that the hub answers first; with the hub down the page stays up and keeps polling, and the Refresh button says the hub isn't answering.
- On a phone, a wake while that check is out no longer takes the short screen height as the new normal, and a deploy's reload is held if someone touches the wall during the check.
- A Refresh tap while a deploy's reload is waiting on the hub reloads as asked, and a second tap after a reload that went nowhere works.
- A hub that hangs or answers with an error (such as 502 while it restarts) counts as not answering, so the wall stays put.
- The Refresh button always comes back, even if a step after the hub check fails.

## [1.14.1] — 2026-11-15

### Changed
- The 3D printer card now sits above the Fleet card, where the family
  looks first.

## [1.14.0] — 2026-11-15

### Added
- The 3D printer has its own card under Fleet: a progress ring, when the
  print will be done, the layer count, nozzle, bed and chamber temperatures,
  what the printer is busy with (changing filament, heating the bed ...),
  any error code, the speed mode, and every AMS spool drawn in its real
  filament color with the one feeding the nozzle lit. It has its own switch
  in Settings. The Fleet card now shows just the servers and the internet.
- The printer card works with an older fleet console too: it then shows the
  state, job, progress and temperatures, and leaves out what isn't sent.
- A print that pauses on an error turns the card red but keeps its time
  left, layer count and loaded spool, and any error code the printer sends
  is shown (an unfamiliar one as sent), never dropped.
- "No error" from the printer, in any spelling, never shows as an error.
- While the printer is getting ready, or when the card is showing stale
  data, it makes no live claims: no progress ring, time left, "heating to"
  or lit spool from numbers that may belong to the last job.

## [1.13.5] — 2026-11-14

### Fixed
- On a phone, a long 3D print file name no longer makes the page wider than
  the screen. The Weather tab cut off the right side of every card (climate,
  fleet, forecast) while a print with a long name was running; the page now
  always fits the screen and the file name ends in "...".

## [1.13.4] — 2026-11-01

### Fixed
- Camera tiles load reliably after a refresh. A tile whose video is playing
  no longer flips to "offline" (and restarts) because one snapshot check
  timed out; a tile whose stream was refused or froze is reconnected by
  itself instead of staying black under a LIVE badge until the next page
  load; and a tile that comes up offline is checked again within seconds
  instead of waiting half a minute. Cameras that are not on screen (the
  wall's hidden phone grid) are no longer checked every 30 seconds.
- Camera tiles judge the picture itself, by the stream's own count of
  decoded frames, so a frozen or black picture is caught on the wall's
  Firefox too, even for a tile scrolled out of view. A camera that answers
  but won't play shows "connecting" (or "no video" after three tries)
  instead of LIVE, and a stream go2rtc refused is reconnected in seconds.
  Coming back to the page or the Cameras tab checks the tiles at once and
  no longer restarts a video that was only paused.
- A camera tile's LIVE badge no longer flashes "connecting" over a playing
  picture, and a camera whose stream keeps reconnecting can't fake being
  live by its frame count starting over.
- A camera whose stream keeps reconnecting without ever being judged is
  treated as stuck after its start window, and a stalled stats read can no
  longer stop the wall's camera checks.
- A single reconnect on a healthy camera stream no longer counts as stuck
  (only one that keeps reconnecting does), so a working tile isn't reloaded.
- The demo wall's weekly dishes turn is always Ruby's this week, so Ava's
  card no longer switches between five and six chores every other week.

### Changed
- Shared CI workflows now come from drench44/ci-shared, and comments and docs no
  longer name private repositories. The optional operator push scanner is now
  named by the `PRIVACY_SCANNER` environment variable, with no default path.

## [1.13.3] — 2026-10-19

### Fixed
- The wall's pointer now hides only after a finger (or pen) tap. A mouse
  click no longer hides it, and turning the mouse wheel brings it back.
- When the ↻ button's calendar sync partly fails, the browser console now
  says it ran with an error (and whether the Google sign-in has expired)
  instead of saying it did not run.

## [1.13.2] — 2026-10-19

### Changed
- The wall hides the mouse pointer while people tap it, and shows it again
  as soon as someone really moves a mouse. Only a browser opened once with
  `?kiosk=1` does this; phones and laptops keep their pointer. (Idea from
  dapperdodger's fork, PR #10, which hid it for good; ours keeps the mouse
  usable.)
- The wall's ↻ button now pulls the calendars (Google, ICS and iCloud)
  before it reloads, so the page that comes back is current instead of up to
  five minutes behind. It waits at most 10 seconds, reloads whatever
  happens, turns its arrow while it works, ignores extra taps, and comes back
  if the reload goes nowhere. Taps within 15 seconds of the last sync just
  reload. Behind it, `POST /api/calendar/sync` answers with what happened
  (synced, or not and why: demo, cooldown, busy, or an error that says when
  the Google sign-in has expired), and no two Google syncs ever run at once.
  (From dapperdodger's fork, PR #6, without its Mealie parts.)

## [1.13.1] — 2026-10-19

### Fixed
- Editing a chore that takes turns no longer quietly changes whose turn it
  is. Changing how often it repeats (say every other Monday to every
  Monday) keeps whoever has it now.
- The chore form says in plain words when an edit keeps the turn ("Ava
  keeps this week, same as before") or moves it ("This moves this week
  from Ava to Ruby").
- When an edit changes the first day a chore comes up (say Fridays only to
  every day), the turn kept is whoever had that same day before.

## [1.13.0] — 2026-10-19

### Added
- Chores can take turns a week at a time: one person has the chore every
  day it comes up this week, the next person has all of next week, and so
  on (pick "Take turns", then "Switch to the next person: Every week").
  The chore's row says whose week it is ("↻ Ruby's week").
- The chores page's Edit button now reads "Edit chores".
- The chore form asks plain questions ("How often?", "Who does it?"),
  shows people as colored name buttons, offers quick emoji and day presets
  (Weekdays, Weekends), and shows who does the chore on the next few days
  (or weeks) before you save, with a one-tap "who has this week". "Each of
  them" makes the same chore for several people at once.
- Chores edit mode lists every chore with what it is in plain words, so a
  chore that is not on today can still be found and edited, and has a
  "+ New chore" button at the top.
- To-dos: drag an item by its handle to another list or another place in
  its list (touch, mouse, or the arrow keys). Tap an item to rename it,
  move it to Now, Soon or Later, or delete it. A moved item lands at the
  end of its new list.

### Fixed
- Scrolling the main page with a seasonal look on was slow on the wall
  (about 20 frames a second with Halloween on). The frosted glass on the
  cards no longer redraws on every scroll frame; it scrolls at a smooth 60.
- A to-do move that can't be saved puts the item straight back and says
  so, a second finger can't break a drag on the wall, and a to-do name that
  is too long says why instead of "tap again".
- The chore preview reads a one-time chore's date directly, so a date far
  in the future can't tie the hub up.
- The chore form's "Coming up" strip says why when the hub refuses the
  chore (a past date, say) instead of promising the save will work, and a
  stuck press on a to-do handle can no longer freeze the list.

## [1.12.0] — 2026-10-14

### Added
- House looks: a private deploy can add its own seasonal photos (those whose
  licences allow use on its own wall but not in this public repo) through
  `seasons/house/looks.js`. They join their season first, can be its
  default, and get the season's snow, lights and decorations. The engine
  ships an empty list. See docs/seasonal-looks.md, "House looks".

## [1.11.1] — 2026-10-14

### Changed
- Cabin Window: snow now clearly falls outside the window: its own
  heavier snowfall with bigger flakes, kept to the window glass, with a
  soft gray edge so the flakes show against the bright snowy view.

## [1.11.0] — 2026-10-14

### Added
- Christmas, Dec 1 to Dec 31: eight warm, snowy looks (a cabin glowing at
  dusk, a cabin window onto snowy woods, a fireside, fairy lights, a lit
  tree, woodsmoke and more). Snow falls in two depths, behind the cards and
  drifting over them, and the photo's own lights glow where they are: lit
  windows breathe, a fire flickers, string lights shimmer. Indoor looks keep
  the snow outside, falling only past the window glass. Like every look,
  any of them can be picked in Settings any time of year.
- Seasons now decorate the wall itself. Christmas hangs a strand of bright
  red, green, gold and white bulbs under the top bar, their glow gently
  breathing, lays frost from a real photo of ice on glass into the card
  corners, and rests a soft drift of snow along the top of each card.
  Halloween strings neon orange, purple and green lights and spins cobwebs
  into some card corners.
- Fall and Thanksgiving leave real leaves resting on the card tops and
  caught in a corner, and now and then one lifts and blows away.
  Thanksgiving also lays two tied bundles of wheat across the top bar.
- Christmas glows land on the photo's lights on phones too, come back
  after a night, and an indoor look never snows in the room while its
  window is still being placed, and opening a menu no longer resets them.
- A colorful Christmas look too: Sleigh Ride, Boris Kustodiev's 1916
  painting of sleighs racing through a frosted pink and gold town.

## [1.10.4] — 2026-10-14

### Fixed
- A dark band still blinked across a row of a card now and then with a look
  on (seen on the wall and on a laptop). On wide screens the cards no longer
  blur the photo live: each look ships a ready-blurred copy of its photo that
  the cards paint instead, lined up with the photo around them. The bats,
  geese and leaves behind the cards keep flying, and the wall's graphics
  chip does far less work. Phones keep the live blur.
- The little bats on the Halloween tiles in Settings hold still, so nothing
  moves under the tiles' small frosted card.

## [1.10.3] — 2026-10-14

### Added
- Fall gains six looks, for nine in all: Golden Light, Aspen Sky and Autumn
  Road (photos), and paintings by Jasper Cropsey (White Mountains), George
  Inness (Sunny Autumn Day) and Claude Monet (Wheat Stacks).

## [1.10.2] — 2026-10-14

### Added
- Thanksgiving gains two more looks, Cranberry Harvest (a bog of floating
  cranberries seen from above) and Vine Rows (red and orange rows on an
  autumn hillside), for seven in all.

## [1.10.1] — 2026-10-14

### Fixed
- Halloween: a black bar flickered across a row of a card now and then
  (seen on the wall and on a laptop). The far bats behind the frosted
  cards, and the spiders, now flap and walk without the sliding strip of
  frames that the frosted glass sometimes drew as a solid bar.

## [1.10.0] — 2026-10-14

### Added
- Seasonal looks are no longer locked to their dates. Tap any look in
  Settings and it shows every day until you change it ("Pick one");
  "Calendar" goes back to changing the look with the dates.
- Thanksgiving: five harvest looks for November (a pumpkin patch, hay
  bales at sundown, a cranberry bog, corn shocks by a farmhouse and
  Jasper Cropsey's 1860 Hudson autumn), with falling leaves in each
  photo's colours, a grain mark, and a skein of birds now and then
  crossing the sky, flapping with real frames from Muybridge's 1887
  flight photographs.

### Fixed
- The Wyze bridge's health check now also probes the bridge's own internal
  go2rtc. That relay can exit alone right after the container starts, and
  the bridge never relaunches it, so the Wyze cameras went dark while the
  container still reported healthy. After three failed tries the check now
  restarts the bridge, which brings the relay back.

## [1.9.0] — 2026-09-23

### Security
- go2rtc's API is no longer published on the LAN. It has no login, and
  `/api/streams` and `/api/config` handed any device on the network every
  camera URL (often a password or token) and let it rewrite go2rtc's
  config. The hub now serves the camera player itself at `/go2rtc/` and
  passes the player's WebSocket through to go2rtc for the configured
  cameras only (the video itself still comes straight from go2rtc's WebRTC
  port). `data/go2rtc.yaml` is mounted read-only. go2rtc's and the
  Wyze bridge's own web pages are on the server's loopback, for debugging
  over ssh.

### Fixed
- go2rtc kept being killed for running out of memory. A camera snapshot
  costs go2rtc an ffmpeg, and every screen probed every camera on its own:
  now screens asking about the same camera at once share one snapshot, and
  a good one is reused for 5 seconds. go2rtc gets 768 MB with no swap (it
  died at 256 MB plus 256 MB of swap) and a Go memory target, so a runaway
  restarts in seconds instead of swapping first.
- go2rtc and the Wyze bridge have Docker health checks, and their `/config`
  folders are named volumes, so a `docker compose down` no longer leaves an
  unnamed volume behind each time.
- The Wyze bridge's web page is published on the port it really listens on
  (5080; the old mapping pointed at 5000, where nothing answers).

### Added
- `GET /health/full`: a report of whether the hub actually works, for deploy
  gates and people. Every source the wall shows (calendar, laundry, weather,
  climate, fleet, cameras) says whether it is fresh and was read by the
  running process; the settings they need (HA_TOKEN, the Google token) and
  whether `config.json` is the one the deploy shipped are checked too.
  `/health` is unchanged (liveness only).
- `/health/full` names a room sensor the climate service calls stale, treats a
  data stamp from the future as an error, and turns a check that crashes
  into a named problem instead of a 500.

### Changed
- Each wall refresh does less work: the calendar reads only the days it
  shows, chore streaks sort the year of history once instead of once per
  person, and the list of available integrations is worked out once per
  refresh instead of about six times.
- The Docker image installs the exact package versions in the new
  `requirements.lock`, runs as a non-root user (uid 1000, the same default
  as `docker-compose.yml`), and the web service drops all Linux
  capabilities. A new `.dockerignore` keeps `data/`, `.env` and the real
  `config.json` out of the build.

### Fixed
- A database write that fails (for example "database is locked") now rolls
  back instead of leaving a transaction open, which could freeze later reads
  on an old snapshot and stop the database log from being trimmed.
- Reading the laundry cycle log no longer blocks the rest of the hub while
  it waits on the database.
- Finished to-dos are deleted 60 days after they were checked off (only
  the last 30 days can be restored), so the list no longer grows forever.
- Turning a person or chore on or off only accepts on or off (1 or 0); any
  other number is rejected instead of quietly hiding it.
- The phone screen-size report now stops reading an oversized report sent
  without a declared size, instead of reading all of it into memory.
- One camera entry in `config.json` that is not an object no longer breaks
  every camera tile, and a hub with no cameras no longer lets anyone probe a
  camera stream named `cam`.
- `/health/full` no longer says `config.json: None` for a healthy config.
- `scripts/install-hooks.sh` no longer bypasses the ci-policy global git
  hooks: when they are the machine's global `core.hooksPath`, it chains this
  repo's `.githooks` behind them (`ci-policy.chainHooksPath`) instead of
  setting `core.hooksPath=.githooks`, which had silently skipped them.
- A double tap on Save in the chore or person editor no longer adds the
  chore or person twice. Save waits for the first save to finish, and
  comes back if it fails.
- The wall keyboard's Done key now saves the person form too, not just the
  chore form.
- A chore tapped in the All chores view counts for the day on screen. If
  that day ended while the view was open, the tap says so and the view
  catches up, instead of ticking the chore on the wrong day.
- The full calendar and All chores views now refresh every minute while
  open and nobody is using them. Before, a wall left on either one showed
  stale events and ticks all day.
- A device that follows the house theme no longer flashes the default grey
  theme on every load before switching. It remembers the house theme and
  paints it straight away.
- The camera health check no longer downloads a full snapshot from every
  camera every 30 seconds. It checks the answer and drops the picture, and
  its time limit now covers the whole check.
- A camera whose name has a quote in it no longer breaks the camera
  health check.
- One part of the wall failing to draw no longer shows the hub as
  "offline" or stops the other parts from updating. The error is logged,
  the rest of the wall still refreshes, and the header reads "live · 1
  panel failed" (or "1 part" for something that is not a panel, like the
  backup badge) in amber until it draws again; hovering names it
  ("Calendar").
- A failed part of the wall that has no plain name yet is still counted in
  the header ("1 part failed") and named by its code name, instead of being
  left out.
- A full-screen dashboard that scales to fit now re-fits when the phone is
  turned or the window changes size, not just when it opens.
- A fast double tap on an iCloud reminder no longer ticks and unticks it
  at the same time. Taps wait until the first one is saved.
- Removed unused styles (`.micro` and the `--p1` colour) and fixed a stale
  comment about when the wall keyboard turns on.
- Deleting an iCloud reminder from the wall now refuses anything that is not
  a reminder, so a stray id can no longer remove a calendar event from iCloud.
- When iCloud is set by environment variables, saving other credentials or
  disconnecting in settings now says so (409) instead of answering ok and
  changing nothing.
- The iCloud credentials file and the Google `token.json` written by
  `scripts/google-auth.py` are now always owner-only and written atomically.
- The wall skips completed reminders before reading them, and no longer shows
  reminders from a list that is gone from iCloud.
- The iCloud sync skips reminders that have not changed since the last sync
  instead of re-reading and re-saving every one (completed ones included)
  each time, saves each list in one go, and no longer keeps copies of
  calendar events or of the whole reminder list that nothing used.
- A reminder list deleted or unshared in iCloud is dropped once every good
  sync for a full day has found it missing (failed syncs in between start
  that day over). Wall changes still waiting for it are kept and set aside
  (and logged) instead of counting as "not yet synced" forever. If the list
  comes back they go out again, except chore reminders for days that have
  passed, which are not sent.
- The missing-list clock no longer trusts a saved time later than now (the
  list would never drop, silently) or a saved value that is not a clock
  store at all (every iCloud sync failed). Both are logged and start over.
- A wall change iCloud keeps refusing (for example on a read-only list) is set
  aside after iCloud refuses it 5 times, instead of retrying forever; failed
  tries during an outage do not count toward that. The sync status says how
  many are set aside, and settings shows how many changes iCloud would not
  take ("kept but not sent") next to the "not yet synced" count. Sending
  changes now stops after 90 seconds a round, so a slow iCloud cannot hold
  up the Google calendar sync.
- A wall change iCloud refuses no longer asks you to reconnect iCloud, and
  neither does a failed change whose web address happens to contain 401 or
  403 (a chore's number, say). The sync reads the answer's status code, not
  the words in the error.
- Picking a different Reminders list for a person now moves their chore
  reminders to it (done ones stay where they are), and a person whose list
  is gone from iCloud no longer gets reminders queued into it every day.
- Settings says when a person's iCloud chore list is gone (deleted, unshared
  or moved), even when every list is gone: the iCloud panel shows "Sam's
  iCloud chore list is gone; pick a new one", the person's editor says the
  same above the list picker (until a new list is saved), and their badge
  reads "iCloud list gone" instead of a tick. The sync status names them
  too. Before, their chores failed to reach iCloud with nothing on screen
  saying why.
- A person's gone iCloud list shows as "(list gone)" in their list picker,
  so picking "none" really clears it, even when no other lists exist.
  Before, "none" already looked chosen and picking it saved nothing.
- A calendar whose last event has moved out of the synced date range no
  longer shows "kept last-synced" for a day when it comes back empty; the
  empty-calendar guard now only holds when events inside the range vanish.
- The off-box backup copy no longer mirrors deletions: a new or empty local
  backup folder (a replaced disk, a changed `FH_OUT`) can no longer wipe the
  history on the NAS. The copy only adds files, and each NAS tier is pruned
  by the same keep counts as the local one.
- Backup snapshots are now single files with no `-wal`/`-shm` leftovers (some
  systems left one next to every snapshot), and leftovers from a killed run
  are swept.
- The changelog check no longer lets a code change skip its entry just by
  also bumping `VERSION`; only a diff limited to the files a release writes
  counts as a release. A pull request that cuts its own release still
  passes, as long as it wrote new entries into that release.
- If iCloud does not say whether a collection is a calendar or a reminder
  list, the sync uses what it knew before instead of treating it as a
  calendar for a round.
- A reminder marked done with a lower-case status ("completed") now reads
  as done, as the iCloud standard says it should.

## [1.8.1] — 2026-09-22

### Fixed
- Calendar times are shown in the house time zone. A calendar set to a
  fixed zone would have shown its events an hour late from November 1.
- Cancelled events from calendar links and iCloud, invites you declined,
  and Google's "working location" and "focus time" entries no longer show.
- A brief Google hiccup no longer flashes "Calendar sync hit a snag"; it
  shows only if the problem lasts an hour. An outage at Google's sign-in
  server no longer asks you to reconnect.
- Chores already checked off today stay done when someone is paused or a
  chore's days are edited. Before, "Pause everyone" could erase that day's
  finished chores.
- When someone is away, only their own rotation turns pass to the next
  person home ("for <name>"); everyone else keeps their usual days.
- A chore whose owner was deleted or turned off no longer vanishes: the
  chores edit mode lists it under "No one to do these" with a Reassign
  button. Deleting a person keeps check-offs they made on someone else's
  chore.
- A chore can't be assigned to a person who doesn't exist, and a future
  day can't be checked off.
- Very long titles wrap instead of running past the edge of a row.
- A finished chore that is still due today still moves to whoever now owns
  it, so an owner back from being away keeps their streak.
- A finished chore kept on the wall after a pause is locked: it stays done
  and can't be unticked by accident. Deleting a chore still takes it off
  today, and ticking tomorrow's reminder on the phone no longer marks
  tomorrow done.
- Declining the only event in a calendar (or it being cancelled) removes it
  at once, instead of keeping it for a day with a "sync hit a snag" note.
- A reminder ticked on the phone for a future day is reopened there, so the
  phone and the wall agree. A refused untick on the wall says why ("it stays
  done") instead of asking you to tap again.

## [1.8.0] — 2026-09-22

### Fixed
- When the away list can't be read, the wall no longer saves that day's
  chore plan into history. A plan built without it could record the wrong
  person as the owner for good.
- Checking off a chore just after midnight now counts for the day the wall
  is showing. Before, it landed on the new day and the tick disappeared.
- If a chore tap is for a day that can no longer be changed, the wall says
  the day has ended instead of asking you to tap again.
- Tapping "I'm back" on the same day as "Going away" now works. The away
  time never started, so it is simply removed. Before, it failed every time.
- An iCloud reminder due at a set time in the evening now shows under the
  right day. Times are read in the hub's own time zone, so a 7pm reminder no
  longer shows up as tomorrow's.
- The backup badge now warns when the copy to the NAS fails or goes stale.
  Before, it only looked at the local snapshot, so it read healthy even when
  every NAS copy was failing.
- The backup now checks that the NAS is actually mounted before copying to
  it. If the mount had dropped, it used to copy onto the box's own disk and
  report success. Now that counts as a failed NAS copy.
- The washer and dryer watcher no longer writes to the database every five
  seconds when nothing changed (about 35,000 needless writes a day), and its
  database work no longer holds up the rest of the hub while it runs.
- The laundry watcher's "still watching" time stamp is saved every 30
  seconds instead of every 5, which cuts another ~17,000 writes a day.
- An iCloud reminder edited on the wall at the same moment a sync pulls it
  can no longer be quietly thrown away. The edit now always waits to be sent.
- "Test connection" for iCloud no longer runs a second sync on top of the
  one already running in the background. It waits its turn, or says a sync
  is already running.
- The Google Calendar sign-in file is now saved all at once, readable only by
  its owner. A crash or full disk while saving can no longer leave half a
  file that looks like the calendar was never connected.
- The health check now makes sure the database can be read. Before, it said
  "ok" even when the database was missing or broken.
- The hub's log is much smaller. It no longer writes a line for every check
  on the washer and dryer, which was about two thirds of it.
- Every container's log is now capped (5 files of 10 MB), and the camera
  relay gets 256 MB of memory instead of 128 MB, which it kept running out of.
- A config change (a new camera, a moved panel) now reaches a wall that is
  already open: the wall reloads itself once it is idle, the same way it does
  after a deploy. Before, cameras and panels kept their old setup until
  someone refreshed by hand.
- After a deploy the wall always loads the new scripts and styles, even when
  the release number did not change. Before, the browser could keep running
  the old script from its cache.
- In the All chores view, a slow answer for a day you already paged away
  from no longer shows up under the wrong day. Before, it could, and a tap
  on it checked off a chore on the wrong day.
- Checking off a chore and then paging to another day before it saves no
  longer shows today's chores under that other day.
- A checked chore no longer flips back to undone for up to a minute when an
  older refresh answers late, and finishing your chores shows the confetti
  once, not twice. The same late-answer fix covers the full to-do list and
  the washer and dryer card.
- Tapping Done twice while a to-do is still saving no longer adds it twice,
  and the box clears once it is added. A different item submitted in that
  moment gets a short note to tap Add again, instead of vanishing.
- An event card opened from the home screen, or the display settings
  popover, now closes by itself after a while like the full-screen views do.
  Before, one left open stayed up for good and also held off the automatic
  reload after a deploy.
- Keyboard use: calendar events and days open with Enter or Space, Escape
  closes the top layer (popover, confirm, editor, event card, then the
  full-screen view), focus moves into a card when it opens and back when it
  closes, and screen readers now hear each layer as a dialog.
- The iCloud connect form keeps the Apple ID you typed when it shows an
  error or a sign-in fails, so you only retype the password. The password
  is still never kept.
- The wall's on-screen keyboard now goes away when the box it was typing
  into disappears, for example when a full-screen view closes by itself.
  Before, it could stay docked over the home screen.
- An iCloud reminder edited on the wall while the hub is still sending the
  previous change is no longer lost. The newer edit now waits and goes out
  on the next sync. The same holds for a reminder deleted or re-added
  mid-send: a deleted one no longer comes back, and a re-added one is kept
  without a second copy in iCloud. If iCloud also changed the reminder at
  that moment, a delete made on the wall still goes through.
- Checking off an iCloud reminder that was just deleted (from a second
  screen) no longer brings it back. The wall says it was already changed on
  another device, instead of acting as if the tap worked.
- A reminder just added on the wall is no longer thrown away when iCloud
  refuses it but has no copy of it either. The hub keeps it and tries again
  on the next sync.
- The hub's log no longer writes a line for every routine check that went
  fine: camera checks, card refreshes, and health checks. These were most of
  the log. Failed checks, changes, and every other request are still logged.

## [1.7.0] — 2026-09-22

### Added
- Laundry: a finished wash now reads **Waiting** (amber) after its half hour
  as Done, until the load is moved: the dryer starting or the washer being
  turned on ends it, and it gives up after 12 hours. In this house's own
  cycle log the wet load sat a median of about 100 minutes, and the wall used
  to call the washer "Idle" the whole time. A dryer starting also ends the
  washer's green Done early.
- Laundry: errors name the fault when the machine reports one ("won't
  drain", "load is unbalanced", "door is open"), and a delayed start says
  when it will start. Both read optional Home Assistant entities
  (`error_entity`, `start_entity`); leave them out and nothing changes.

### Changed
- Laundry: the ring shows the share of the cycle left, against the machine's
  own cycle length (optional `total_entity`), instead of a 60-minute dial
  that sat full and frozen for the first 50 minutes of a long wash.
- Laundry: plain words for what the machine is doing ("Sensing load",
  "Draining", "Cooling down"). Load sensing shows "Starting" instead of a
  time that is 15 to 20 minutes too long, and a dryer holding "1 min" while
  it cools reads "Cooling, almost done".

### Fixed
- Laundry: the dryer no longer shows "1 min" (once, "6 min") for the first
  minutes of every load. That is LG's placeholder; the card now uses the
  cycle's real length until the machine reports a real finish time.
- Laundry: the placeholder fix only acts on a cycle start the hub actually
  saw, in the cycle's first minutes, so a hub restarted mid-cycle never moves
  a real finish time, and a dryer's wrinkle-care tumble never counts as a
  new load.
- Laundry: a cycle that began while Home Assistant was unreachable, or
  while the hub was restarting, is not mistaken for one the hub saw start.

## [1.6.1] — 2026-09-22

### Changed
- Fall leaves drift sideways and tip in 3D as they fall, instead of sliding
  down straight lanes flat to the glass.
- Halloween's spider on a thread now hangs head-down from its abdomen, the
  way real ones do, with its legs still while the silk pays out and working
  on the climb back. One bat's wingbeat was slowed so it no longer stutters.

### Fixed
- At night some far bats hung frozen mid-sky with their wings still beating.
  They now go at night, like the rest of the moving layer.
- A checked-off to-do now leaves the list five minutes after it's checked
  (tap it again inside that window to undo) and moves to "recently done",
  instead of staying on the wall, struck through, until midnight.
- A phone (or the wall's full list) left open on the To-Dos view now picks up
  check-offs made elsewhere on the next refresh, instead of showing them as
  open until it is closed and reopened.
- Turning iCloud off in Settings no longer leaves the To-Do card showing an
  empty iCloud list; it shows the local list until iCloud is switched back on.

## [1.6.0] — 2026-09-19

### Added
- Halloween seasonal looks, October 1 to 31 (inside fall, which keeps the
  rest of its window). Five photographs — **Lantern Night** (the default),
  **Witching Hour**, **Haunted Pines**, **Moonrise** and **Bare Branches** —
  each with its own accent (pumpkin orange, violet, neon green, amber) and a
  purple-and-green haze over the photo. Bats cross the sky on a real drawn
  wingbeat, one spider lets itself down on its thread and climbs back, another
  lives on the glass and wanders it all day, and fine webs hang in two
  corners. Nothing moves at night or for reduced motion, nothing can take a
  tap, and everything shrinks on a phone.

### Fixed
- A seasonal creature driven from JavaScript can no longer be left frozen
  on the wall with its legs still moving: every move now stops cleanly
  however it ends, and the spiders stand down the moment their layer goes
  (no look painted, night, reduced motion, or a background tab).
- The bats' wingbeat is drawn by the graphics chip rather than repainted
  every frame, which matters on the wall's small integrated graphics.
- On a phone in October, the Settings preview tiles showed no cobwebs: the
  wall's own placement was reaching inside the tiles.

### Changed
- Seasonal glass is more transparent in every theme (Light 80 to 66% opacity,
  Soft 82 to 68, Blue 70 to 56, Grey 68 to 54, Black 76 to 62), with a little
  more blur (22px to 26px) so small text stays clean, and a touch more
  contrast in the card edges to hold the empty checkbox rings: more of the
  photograph shows through. Affects fall as well as Halloween. With **Season** off the
  wall is unchanged.

## [1.5.0] — 2026-09-19

### Added
- Seasonal looks. Turn **Season** on in the gear menu and the wall follows the
  calendar: a real photograph fills the screen, the dashboard floats on it as
  frosted glass (cards, section titles and the top bar), leaves fall at two
  depths (big, sharp ones drifting over the cards and smaller ones behind the
  glass, softened by it), and a small mark sits beside the wordmark. Fall
  (Sep 1 to Nov 30) ships **Aspen Grove** (the default), **Misty Road** and
  **Maple Sky**, picked per device from live preview tiles under All settings,
  each crediting its photographer. A house can turn seasons on for every
  fresh device with `theme.season` in config.json.
- Every theme keeps its own character with a season on: Light is white glass,
  Soft warm cream, Blue navy, Grey neutral grey and Black near-black over a
  deeper dusk, with each theme's own text and border colours. The look brings
  the photo, the leaves and an accent matched to the photo.
- Quiet by design: the leaves never block a tap and stay under the top bar,
  every menu and the phone's tab bar. At night the near leaves go away, the
  far ones pause and the glass turns nearly solid. With reduced motion the
  near leaves are hidden and the far ones rest behind the glass. With Season
  on but nothing in season, the menu says when the next season starts. With
  seasons off, the wall is exactly as before.
- The photos ship sharp, 2560px wide and never softened: public domain
  (National Park Service) and CC0, with the leaf shapes from Twemoji
  (CC-BY 4.0) and Phosphor Icons (MIT), all credited in
  `static/seasons/CREDITS.md`. `/seasons/` is served `no-cache`, so a
  replaced photo reaches phones after a release.
- `scripts/prep-season-photo.py` turns a downloaded photo or artwork into a
  look's image: converted to sRGB, flattened, 2560px WebP, metadata stripped,
  and it never silently overwrites a shipped photo. Pillow joins CI's
  test-only installs for its tests.
- `docs/seasonal-looks.md`, the design standards for seasonal and holiday
  looks: the bar, what failed and why, what comparable products do, the glass
  and readability rules, allowed image sources and licences, a step-by-step
  for a new look, and the lessons from the fall build. New visual gates in
  `docs/adding-a-feature.md` (all five themes, pixel-diff the off state,
  widest phone content, menus over new layers). CLAUDE.md points to both.

### Changed
- Settings is regrouped. **Display** keeps Theme, Accent and Columns, the new
  **Seasonal looks** card holds the season switch and the look picker, and
  Layout and Auto-return move to their own **This screen** card, since they
  are about how one device behaves rather than how the hub looks. The gear
  popover gains a Season row and a thin divider between the same two groups.
- While a seasonal look shows, the Accent swatches dim and ignore taps, with a
  short note saying the look sets the color. Your accent comes back as it was
  when the look ends.

## [1.4.1] — 2026-09-17

### Fixed
- The weather card keeps its real dawn and dusk when the weather feed is set
  to a 12-hour clock. The feed can now send sunrise and sunset as "6:58 AM"
  instead of "06:58"; the card's sky phase only understood the second shape and
  would have quietly fallen back to fixed dawn/dusk hours. The weather tile now
  turns either shape into "HH:MM" before the card sees it, and anything
  unreadable still falls back as before.
- A sunrise or sunset the weather tile cannot read is now logged, once per new
  shape, so the next change to the feed's clock format shows up in the logs
  instead of quietly on the wall.
- Documented why `icloud_caldav` is allowed to leave the registry when its
  credentials are missing while laundry may not: the Settings overlay draws the
  CalDAV connect panel either way, so an absent row still has a visible way to
  fix it. No behavior change.
- Laundry no longer disappears when something about it breaks. A hub with
  laundry configured but unusable now stays in the integration registry with a
  `needs_auth` or `error` status, so the wall renders an honest "Laundry
  unavailable" card and the settings row says which. Previously the integration
  dropped out of the registry entirely, taking the card and its own settings row
  with it, while `/health` kept answering 200. That covers every way it can be
  configured and not work: no `HA_TOKEN`, a token Home Assistant rejects, and a
  `laundry` config block that nothing valid survived (a typo'd entity key used
  to delete the integration outright, logged once at warning level and nowhere
  else). Startup logs the misconfiguration once, except under `DEMO`, which
  serves canned laundry and is not broken.
- A whole-feed outage now marks the settings row too, not just the log. Home
  Assistant being down, or every configured entity being renamed at once, left
  the row reading healthy beside a wall that said "Laundry unavailable", which
  is the original incident in miniature: the one surface an operator checks says
  nothing is wrong.
- A machine stuck offline while its sibling reports is no longer invisible.
  `available` is an OR across machines, so a renamed washer entity left the tile
  healthy, the card showing a dash, and nothing logged past the first warning.
  It now escalates once per machine, marks the settings row, and clears when the
  machine reports again.
- A Home Assistant token that is rejected rather than missing is an error, not a
  quiet outage. `401`/`403` used to be logged once at warning level and then
  suppressed "until it recovers", which is indistinguishable from HA restarting
  except that a revoked token never recovers. Credential rejections now need
  three in a row before they are called revoked (a reverse proxy or HA's own
  ip_ban answers 403 too, and those heal), then get their own error and latch,
  with a recovery line at a level that is visible wherever the error was.
- The watcher escalates once when the feed has been unavailable for five
  minutes, and requires sustained recovery before closing the incident: a feed
  that worked one tick in twenty used to reset the clock forever and never
  escalate while the wall flickered. The card's own hold is unchanged, so a
  brief blip still does not flicker.
- A failing completion history is latched and named. It cannot blank the card,
  but without it a load that finished and powered itself off renders as a bare
  "Idle", and at one tick every five seconds it was writing a warning with a
  traceback about 17,000 times a day, burying the errors above.
- A whitespace-only `HA_TOKEN` is treated as no token everywhere. It used to be
  "present" to the registry and "empty" to the startup check, so the hub could
  report an empty token for a card it was busy rendering, and still send a
  malformed `Authorization` header to Home Assistant.

## [1.4.0] — 2026-09-16

### Changed
- The calendar can now sync 400 days ahead instead of 90, so paging the month
  view into next year no longer hatches every day as "not synced". The default,
  the example config, the frontend's fixed fetch and the endpoint's ceiling all
  move together, and a guard test pins the chain (config window >= frontend
  fetch <= API ceiling). **An existing install keeps its own window until
  `calendar_window_days` is raised in its private `config.json`** — that file is
  operator-owned and bind-mounted over the baked copy, so upgrading alone
  changes nothing.

### Fixed
- The calendar no longer claims to have synced days it never cached. The
  reported window came from config alone, so widening the config advertised ten
  extra months the moment the app restarted, and a calendar source that kept
  failing kept its old rows while the window still promised the full range. In
  both cases the uncovered days rendered as "nothing scheduled" instead of
  hatched. The window is now the range the last SUCCESSFUL sync actually
  covered, intersected with config and the fetch.
- A calendar fetch that fails with nothing cached no longer renders every day as
  confidently free. It reported no window at all, and the out-of-window check
  fails open, so a year of days read "nothing scheduled" under a banner claiming
  it was showing the last events it saw.
- A failed calendar fetch now preserves the real reason (a 422 from a
  misconfigured window, a 5xx) in the payload and the browser console, instead
  of relabelling every failure "unreachable" and discarding it. The wall's own
  copy stays deliberately non-technical; this is for whoever diagnoses it.
- Opening the calendar no longer shows a whole month as free before it has any
  data. The first paint happens before the fetch resolves, and with no window
  yet it rendered every day as "nothing scheduled" under no banner at all —
  indefinitely, if that fetch hung rather than failed. It now paints from the
  window the wall already has, falls back to claiming nothing, and says the full
  calendar is still loading so the part it hasn't filled in doesn't read as
  final either.
- Running in demo mode no longer writes calendar coverage into a real database.
  Setting `DEMO=1` against a real install (which the README describes for
  compose) stamped a record saying days had been synced when nothing had fetched
  them, and it outlived turning demo mode back off. A demo wall that was already
  set up also keeps working after an upgrade, instead of marking every day "not
  synced", and its window now tracks today instead of the day it was first set
  up.
- A demo wall that was already set up keeps working after an upgrade. The demo
  records which days it can vouch for, and that record was only written when the
  sample family was first created, so an existing demo marked every day "not
  synced" instead. It is now repaired whenever the wall is opened, and follows
  today rather than the day it was first set up.
- An enabled iCloud *reminders* list can no longer mark a healthy calendar as
  not-synced. Reminder lists carry no events, but counted toward the check for
  whether iCloud had anything to say about the window.
- The startup warning covers `calendar_past_days` too, not just the forward
  window. An install's own config.json is the one place this misconfiguration
  can live, and half of it was going unreported.

## [1.3.7] — 2026-09-15

### Fixed
- Weather-card clouds now drift smoothly and continuously. The card redraws
  every minute, and each redraw restarted the clouds from a fixed spot, so they
  jumped back once a minute. Every sky animation (clouds, sun glow, stars,
  rain, snow, fog) now picks up from the wall clock, so a redraw lands exactly
  where it already was.

## [1.3.6] — 2026-08-31

### Added
- Family Hub can be installed to the iPhone home screen (web-app manifest +
  Apple standalone meta + app icons). Added from Safari's Share → Add to Home
  Screen it launches with no browser toolbar at all — the surest cure for the
  tab-bar gap below, because there is no toolbar whose stale inset could strand
  the tab bar.

### Fixed
- Phone tab bar stuck partway up the screen over a black gap when a backgrounded
  iOS Chrome tab comes back (the recurring case #45/#53/#80 kept missing): the
  hub now detects the stuck-short viewport on wake and reloads once to clear it.
  The wrong height lives in Chrome's per-tab toolbar-inset bookkeeping, not the
  page, so every measurement agrees on the wrong number and no CSS/height fix
  could reach it — only a reload resets that state. The reload can never loop:
  three independent guards bound it (per-height one-shot, a 20s minimum gap, and
  a hard per-session cap), it never fires while a text field holds unsaved text,
  and if a reload does not cure the height it accepts that height as the new
  normal instead of fighting it. Kill switch `localStorage['fh-selfheal-off']=
  '1'`. Every notable wake posts its viewport numbers to `/api/diag/viewport`
  (with a live readout in Settings), so the next occurrence is read off the box
  instead of guessed.

### Changed
- The full-screen calendar now opens on the text-rich Week (agenda) list on a
  phone, and on the month grid on the wall. The phone month grid hides event
  titles (7 columns are too narrow), so it opened to a screen of unlabeled
  color strips; the agenda list shows every event's time and title. The wall is
  unchanged. The choice mirrors the CSS phone split exactly (`data-layout=
  "desktop"` forces the wall, else the `max-width:1000px` query decides).

### Fixed
- The calendar's "today" fallback no longer used UTC (`toISOString`) when the
  server date was unavailable — on a US evening that rolled to tomorrow and
  could open the wrong month / mark the wrong day. It now uses local-midnight
  math like the rest of the calendar.
- Drilling into an adjacent-month day cell (a leading/trailing padding day) now
  titles the day view with that day's own month instead of the grid's month.

## [1.3.5] — 2026-08-29

### Fixed
- Phone tab bar no longer sticks partway up the screen over a black gap when
  a stale iOS Chrome / Safari tab comes back (third and structural fix). The
  phone shell body is now a `position: fixed; inset: 0` box, so the browser
  itself sizes it to the viewport on every layout. The JS-measured `--app-h`
  height var (innerHeight + visualViewport + settle timers, #53) and the
  `100dvh` fallback before it (#45) both froze a wrong height when iOS
  settled the viewport without firing any event; there is no measurement
  left to go stale. The measurement code, its listeners, and its tests are
  removed.

## [1.3.4] — 2026-08-25

### Added
- Fleet Console: the card now surfaces the fleet-admin vitals the rollup
  grew: a CPU / RAM / storage / hottest-temp grid, an internet line (link
  capacity when up, a red "Internet DOWN" when not), an open-alerts badge,
  and the worst problem promoted to a prominent severity-coloured line when
  the fleet is not nominal. The tile proxy passes the new nullable fields
  through (`fleet.alerts/cpuPercent/memPercent/storageUsedBytes/
  storageTotalBytes/hottestTempF`, `internet.up/downMbps/upMbps`); a
  missing/wrong-typed `internet` block is muted, not fatal. Every null vital
  renders as "n/a", never a fabricated 0, and the DEMO payload gained
  representative vitals so the richer card shows in demo/offline runs.

## [1.3.3] — 2026-08-25

### Added
- Fleet Console: registry descriptor + fail-soft tile proxy for a separate
  fleet console app's compact rollup (host status + 3D-printer status),
  gated behind a `fleet` config block (`{base, label?}`, no config = the
  integration doesn't appear). Server side only so far — no card, no DEMO
  payload, no mobile surface yet.
- Fleet Console: DEMO payload (a healthy fleet + a printer mid-print) so the
  card shows in demo/offline runs, plus the native wall/phone card itself —
  a system-health line ("N of M hosts up", the worst problem in words when
  not nominal) over the printer's state, job, progress bar, ETA, and F
  temps. Rides the panels column under Laundry on the wall and the Weather
  tab on the phone (no tab of its own). A "Console" button opens the full
  dashboard full-screen when a `fleet` panels entry is configured; the
  integration toggle switches the card off with the same registry hook
  every other tile uses.

### Fixed
- Fleet Console (three-agent review): a null/missing/unrecognized
  `fleet.health` or `printer.health` no longer defaults to a healthy green
  dot — it's now a neutral grey "unknown" tier, since a rollup that failed
  to report health is not a confirmed-healthy one. `fleet_tile`'s
  fail-soft `except` is narrowed to the specific fetch/decode/validation
  errors it actually expects, and the trimmed result dict is now built
  after that guard, so a real bug there surfaces instead of being read as
  "unavailable". The `fleet.label` config (already accepted and
  documented) now actually reaches the card header instead of being
  dropped. A last-good card riding out a fleet-proxy failure is now
  visibly dimmed with a "stale" badge from the very first missed poll,
  not only once the card gives up after three. A missing `online` field
  and an out-of-range `progressPercent` (e.g. negative or over 100) no
  longer render as a fabricated "online"/"finished" reading.
- Calendar agenda: on the wall's desktop width, a later media-query rule
  (`.cal-ev { padding: 6px 0; }`) was overriding `.cal-ev-allday`'s own
  horizontal padding, so the all-day/multi-day event bar's title and
  "day X of Y" tag sat flush against both edges of the bar. Scoped the
  media-query rule to `.cal-ev:not(.cal-ev-allday)` and widened the
  all-day bar's own inset (6px 12px -> 6px 14px) so both sides read with
  a comfortable gap again.

## [1.3.2] — 2026-08-24

### Changed
- Calendar agenda (home feed + week / day view): all-day events are now a calm
  tinted row — a soft wash of the event color with a solid colored left edge
  and normal-weight text — instead of a saturated solid bar. A top-to-bottom
  list has no span to draw and a multi-day event repeats one row per day, so
  the solid fill read as noise; the solid spanning bar stays in the month grid,
  where it actually spans days.

## [1.3.1] — 2026-08-24

### Changed
- Calendar redesign. The full-screen month is one hairline-ruled sheet: all-day
  and multi-day events draw as ONE bar spanning the days they cover (clipped to
  an arrow tip where they carry into the next week), timed events sit under
  them as dot + time + title, and past four rows a per-day "+N more" opens the
  day. Today is a filled accent circle on the date. The week view and the home
  card lead each day with a date badge (today's header band tints with the
  accent), all-day events render as the same colored bar tagged "day 2 of 4"
  when they're one day of a run, the outlined ALL DAY chip is gone, and the
  overlay's day cards sit with air between them instead of stacked flush. Demo
  data gains three multi-day events so the README screenshot shows the bars.
- Full-screen week / day view: each day card now has a 16px gap below it so
  the days read as separate cards, not one endless list.

### Added
- Weather card: a 5-day forecast strip at the foot of the card — each day shows a
  drawn condition glyph (not emoji, so the wall's Firefox renders it cleanly) with
  the high over the low, "Today" anchored in the accent color. It draws from a
  `dailyForecast` array on the weather feed and stays hidden until the feed
  provides one (fewer than 2 days → nothing shows). The card's height is bought
  back from a slightly shorter sky plus small trims to the climate/laundry cards,
  so the panels column stays on the 1080-tall wall. See `docs/weather-feed.md` for
  the feed contract.
- `docs/weather-feed.md`: the full `wx.json` feed contract — every field, how to
  read the live feed, and the fact that it carries no multi-day forecast (only
  today's high/low, a 24h temp curve, and a 12h AQI curve) — so the daily-forecast
  data question never has to be rediscovered.
- On-screen keyboard: a ✕ Cancel key beside Done that closes the keyboard
  without saving and clears what you typed — for when you change your mind.
- On-screen keyboard: two-page symbol layer (`?123` / `#+=`) and a categorized
  emoji picker — a tab strip (smileys, people, animals, nature, food, activity,
  travel, objects, symbols) over a scrollable grid, plus a 🕐 Recently-used tab
  that remembers your go-to emojis. Backspace is grapheme-aware, so one tap
  deletes a whole emoji. Every emoji is color-verified against the wall's font.

### Changed
- The three list columns — chores, calendar, and to-dos — are a little denser on
  the wall (mouse-only, so below the phone touch targets): tighter rows, card
  padding, and inter-card gaps fit another item or two before scrolling. Phones
  and the mobile layout are unchanged.

### Fixed
- On-screen keyboard can be re-summoned after Cancel/Done: the keyboard now
  blurs the field when it hides, so tapping the same box again brings it back
  (before, the still-focused field fired no focusin and a later Done no-oped).
  Added `scripts/wall-smoke-test.py` — a Marionette smoke test that drives the
  real wall Firefox, which is how this was caught.
- On-screen keyboard is now **wall-only** and works on a wall whose browser
  reports itself mouse-only (Firefox under Wayland delivers the touchscreen as a
  mouse, so the old touch gate never fired there and the OS keyboard took over).
  Open the hub on the wall once with `?kiosk=1` to turn it on (remembered
  thereafter; `?kiosk=0` clears it); the served fields are then marked read-only
  so the OS keyboard stays out of the way. It no longer appears on phones or
  laptops, which keep their own keyboard. See `docs/on-screen-keyboard.md`.
- On-screen keyboard no longer needs a second tap to appear: a background to-do
  refresh was rebuilding the focused input and dismissing the keyboard the
  instant it opened.

## [1.3.0] — 2026-08-18

### Added
- Away / pause mode for chores: mark a family member away (open-ended — set it
  when they leave, tap "I'm back" when they return, back-date it if you forgot)
  and their away days read as rest, so a trip never breaks a streak. Rotation
  turns fall to whoever's home; a fixed chore can pass to an optional backup,
  who is shown "covering for" it and gets the streak credit — on the wall AND
  through the iCloud mirror (the reminder moves to the backup's list and an iOS
  check-off credits them). "Pause everyone" covers whole-family trips. Away is
  a pure overlay over the frozen history: nothing recorded is ever rewritten,
  and deleting an away period restores exactly what was there before.

### Changed
- Laundry is now real-time. A server-side watcher polls Home Assistant every
  5 seconds for the whole cycle (not just near a projected finish) and pushes
  every change to open walls over a live stream (`GET /api/laundry/stream`),
  so the card reflects a machine's actual status within seconds instead of up
  to ~1.5 minutes. Finish detection and the cycle log no longer depend on a
  browser being open — the server observes every transition itself. The old
  endgame fast lane (chained 10s re-polls + a two-speed server cache) is
  retired; the 60s poll remains as a fallback.

### Fixed
- An observed washer/dryer finish now keeps showing **Done** through the
  machine's own auto power-off (LG machines turn themselves off 30–90s
  after the end-of-cycle chime with the load still inside), for the same
  30-minute hold a missed finish gets. Previously a perfectly observed
  finish showed Done for barely a minute — and the real-time watcher
  observes every finish, so every finish took that short path. A person
  powering the machine on clears Done immediately — including mid-hold —
  and a stale end stamp is never re-presented as a fresh Done (the refusal
  is recorded in the cycle log).
- A chore mirror error left latched from an earlier two-way tick no longer haunts
  the settings row forever: switching iCloud back to read-only now clears the
  stale error on the next tick.
- Coming home no longer costs you your streak. If someone covered your chore
  while you were away and you tap "I'm back" the same day, the day now counts
  as finished for you, exactly as the tick on your card already showed. The
  same fix keeps the covering person's day whole when someone leaves mid-day.
- A one-time chore that falls inside an away stretch with nobody to cover it
  no longer disappears for good — it stays on the away person's card (and
  their phone) instead of pausing into a day that never comes back.
- Deactivating someone who is still marked away no longer leaves their chores
  parked on their fill-in forever.
- Chores on your phone follow the away overlay properly: checking one off in
  Reminders now credits whoever the wall says owns it today, a chore you
  finish on the wall is no longer marked done on the away person's phone, and
  a reminder you already completed never reopens itself.
- A chore mirror that fails now says so in settings instead of failing quietly
  behind a green badge.
- The fill-in picker only offers people who can actually cover — nobody who
  has left the household or is away themselves — so a covered chore can't
  quietly disappear.
- "Pause everyone" no longer locks the chore editor: you can still add and
  edit chores for someone while they're away.
- Browsing back to a past day still shows who the fill-in was covering for,
  long after the trip has ended.
- The day browser now carries the same "away status unavailable" note the
  main screen shows, and tapping a chore off while that's broken asks you to
  try again instead of crediting the wrong person.
- `chore_mirror_horizon_days` (how far ahead chores are pushed to each phone)
  is now a real setting in `config.json`, documented in the example file.

## [1.2.1] — 2026-08-18

### Fixed
- Weather sky clouds now drift smoothly at any width. The drift animation exited
  at a fixed offset tuned to the narrow desktop column, so on the wider
  mobile/full-screen weather view a cloud was still mid-sky when it snapped back
  to the left — a visible "reset". The exit is now relative to the sky's own
  width, so the wrap-around always happens off-screen.
- `changelog-guard` no longer fails a release PR: a diff that bumps
  `VERSION` (a `scripts/release.py` release, which rolls `[Unreleased]`
  rather than adding a bullet) is now exempt. Releases can PR on their own.

## [1.2.0] — 2026-08-17

### Added
- Native chores: chore routines now mirror into each person's iCloud Reminders
  list, two-way. New routine types — every-N-days, biweekly, and due-time
  notifications — in the chore editor; a per-person iCloud-list mapping in the
  Chores admin. The wall stays the source of truth (rotation, streaks, frozen
  history) while chores appear natively on each iPhone (Reminders app, Siri,
  notifications): check one off on the wall or in iOS and both stay in sync, edit
  a chore and its reminders update, and rotation hands each occurrence to the
  next person's list automatically. Read-only by default; two-way is opt-in.
  Requires a one-time per-person list share from the hub's iCloud account.

### Fixed
- `scripts/release.py` no longer prints "restored files … nothing committed" when
  the post-commit-failure `git checkout` restore *also* fails — that false
  clean-tree claim could lead to re-running release on a partially-written tree.
  It now reports the double failure and points at `git status`.

## [1.1.0] — 2026-08-17

### Added
- Backup-health badge: the wall header shows an amber "Backup stale" pill once
  the last successful `hub.db` backup is older than `BACKUP_STALE_HOURS`
  (default 36h) — hidden while healthy. A successful backup records a heartbeat
  in `hub.db`, `/api/hub` carries the status (fails-soft), and a stale heartbeat
  also catches a backup that stopped running entirely.
- Versioning system: a single `VERSION` source of truth, this changelog, git
  tags, and a `scripts/release.py` bump-roll-tag ceremony.
- Enforced changelog: a CI `changelog-guard` job and a local pre-commit hook
  block a `src/**` change that adds no `[Unreleased]` entry.
- Auto-published GitHub Releases: pushing a `vX.Y.Z` tag publishes a Release
  whose notes are that version's changelog section.
- A debug/ops version readout: `GET /api/version` returns `{version, build}`,
  and a quiet `family-hub v<version>` line shows at the foot of the Settings
  overlay. No changelog on the wall — releases live on GitHub.
- README CI / latest-release / license badges.

### Changed
- Static asset cache-busting is unified to the app version (`?v=<version>`), so
  the css/js cache-busts can no longer drift apart or lag a branch.

### Fixed
- The release-tooling dry-run test no longer pins itself to the live repo's
  `[Unreleased]` state, so the first real `scripts/release.py` cut (which empties
  `[Unreleased]`) doesn't break the test suite.

## [1.0.0] — 2026-08-17

The baseline: the family wall-dashboard as it runs in production.

### Added
- Chores wall with per-person cards, rotations, streaks, and a week strip.
- To-Dos with Now/Soon/Later tiers and a bounded wall digest.
- Calendar (Google + iCloud/CalDAV) with a full-screen overlay.
- Live camera tiles (go2rtc / Wyze bridge) and a full-screen camera grid.
- Weather, climate, and laundry tiles, each fail-soft and demo-shaped.
- A registry-driven Settings surface: every feature and integration toggles off.
- Mobile app-shell reflow with a fixed tab bar, plus a DEMO mode for screenshots.
