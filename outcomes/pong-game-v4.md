# Pong Game v4

Personas: child aged 5 and up, Android phone user, desktop user
Repository: tjgionet/pong

On 2026-12-29 every rule of the first three versions was checked against the others, the live game was measured, and the owner played a trial and chose. The live game could be won without playing, because the computer returned every ball straight down onto a bumper that never had to move. A ball at 70° moved nearly three times as fast as one going straight down. A game left running off screen won itself. The court did not fit a narrow phone, and the arrow keys moved the bumper as fast as each computer's keyboard repeats a key. Everything else in versions 2 and 3 stays as it is; where one of them says 70°, it is now 45°.

## Done when
- The computer's bumper returns every ball at a random angle of up to 45° either side of straight down.
- No ball ever moves at more than 45° from straight up or down: the player's bumper gives 0° at its centre and 45° at its edges, and a new ball, an obstacle and a split each give a random angle within 45°.
- While the game cannot be seen, because the person is in another tab or app or the screen is off, everything in it stands still: the clock, the balls, the obstacles and the score. When it can be seen again it goes on from where it was.
- The whole court can be seen at once on every screen, in the same shape, with nothing cut off, and a change of the screen's size or direction does not change the game being played.
- Holding a movement key moves the player's bumper at one steady speed, the same on every computer: from one side of the court to the other in about 0.6 seconds. It stops when the key is let go.
- Dragging a finger moves the player's bumper as far across the screen as the finger moved, whatever size the court is shown at.

## Map
- Ball speed: its vertical speed takes it from top to bottom in about 3 seconds at the start of a game; it goes up by the same amount at 20, 40, 60, 80 and 100 seconds, to twice that; nothing else changes it
- Ball angle: where the ball hits the player's bumper; random for a new ball, for a return by the computer's bumper, at an obstacle and at a split; never more than 45°; a side wall turns it round
- Player's bumper: a finger dragged, or the left and right arrow keys or A and D; it stays inside the court
- Computer's bumper: it lines up with the ball nearest the top, and returns every ball
- New ball: one starts at the top, in the middle, when no ball is left and the player has lives; it starts one second after the last one is lost
- Obstacle: one appears at 30, 60 and 90 seconds, each in its own place, and stays; it turns a ball in a random direction or, from 90 seconds, may split it
- Balls in play: a split adds one, never to more than 2; a ball that passes the player's bumper is gone
- Lives: 3 at the start; one is lost for each ball that passes the player's bumper
- Clock: seconds played since the start; it stands still while the game cannot be seen
- Score: the whole seconds on the clock when the game ends
- Ending: a win with fireworks at 120 seconds; a loss without them when no life is left
- Court size: the largest that fits the screen whole, always 2 wide to 3 high

## Settled
- The computer returned every ball straight down, so a game nobody played was won. Decided: it returns the ball at a random angle. In 300 simulated games with nobody playing, none is won and the game ends after about 16 seconds.
- The same time from top to bottom makes a ball at an angle faster along its path: nearly 3 times at 70°, 1.4 times at 45°. Decided: the time from top to bottom stays the same, and 45° is the widest angle.
- A smaller angle leaves the player's bumper with less sideways aim: halfway from its centre to its edge gives 22.5°, not 35°. Decided: 45° at its edges, and in equal steps between.
- At 100 seconds a ball takes 1.5 seconds from top to bottom. Decided: about 3 seconds at the start, and twice as fast at the end.
- A new ball could start straight down or at an angle. Decided: at a random angle.
- The clock ran while the game was off screen, so leaving won it, with a score above 120. Decided: the game pauses while it is off screen.
- Nothing said how a paused game goes on. Decided: at once, from where it was, as in the trial.
- The court was always 400 wide, and a phone 360 wide cut it off. Decided: the court always fits the screen.
- The bumper's speed followed each computer's key repeat. Decided: one steady speed while a key is held, the speed of the trial. With both directions held, it stands still.
- An obstacle may appear where a ball is. Decided: that counts as hitting it.
- Two balls may come down close together and far apart. In simulated games, a player who follows the lowest ball loses most lives after the split. Decided: it stays so, as the hardest part of the game.
- Two balls may reach the top at the same moment, where one bumper cannot stand under both. Decided: the computer returns both.
- The last life may be lost at the moment the clock reaches 120 seconds. Decided: that is a loss.
Trial: the owner used the playable rules trial on 2026-12-29 and chose in it the same time from top to bottom, random returns, random starts, 45° and 3 seconds, with the pause, the fitted court and the steady keys that the trial had
