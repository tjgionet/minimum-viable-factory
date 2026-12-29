# Pong Game v3

Personas: child aged 5 and up, Android phone user, desktop user
Repository: tjgionet/pong

Version 2 is built. Played on 2026-12-29, it showed three faults its tests had missed, and the owner decided one rule should go. The ball's pace followed the screen's refresh rate, so on a phone that refreshes 120 times a second it was twice as fast as meant for a child of 5. After a split, losing the first ball brought in a new one while the other was still in play. The fireworks for a win played behind the dark end screen and could barely be seen. And the computer's bumper no longer gets faster: it always lines up with the ball, so a speed of its own meant nothing. On 2026-12-28 the owner also decided that a ball need not start straight down. On 2026-12-29 the owner decided that the ball's vertical speed is what stays the same, so that the game is consistent: every ball takes the same time from top to bottom, whatever the device and however fast it moves sideways. It still goes up in equal levels every 20 seconds. Obstacles no longer speed the ball up. Everything else in version 2 stays as it is.

## Done when
- A ball takes the same time to go from the top of the play area to the bottom on every device and at every angle: its vertical speed is the same, and only its sideways speed differs. At the start of a game that time is about 3 seconds.
- While a ball is still in play, no new ball starts; once none is left and the player has lives, one new ball starts.
- When the player wins, the fireworks are drawn in front of the end screen, in full brightness, and the score and the Play Again button can still be read and used.
- The computer's bumper has no speed that changes with time: from the start of a game to its end it lines up with the ball it tracks and returns it.
- Every new ball, at the start of a game and after a lost life, leaves the computer's bumper at the top at a random angle of up to 70° either side of straight down, the same angles the player's bumper can give.
- The ball's vertical speed goes up by the same amount at 20, 40, 60, 80 and 100 seconds, to about twice what it was at the start. Nothing else changes it: not a bounce, an obstacle, a split or a lost life.
- Hitting an obstacle sends the ball in a random direction or, only at 90 seconds or later, splits it into two.
