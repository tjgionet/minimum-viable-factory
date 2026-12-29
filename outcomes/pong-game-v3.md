# Pong Game v3

Personas: child aged 5 and up, Android phone user, desktop user
Repository: tjgionet/pong

Version 2 is built. Played on 2026-12-29, it showed three faults its tests had missed, and the owner decided one rule should go. The ball's pace followed the screen's refresh rate, so on a phone that refreshes 120 times a second it was twice as fast as meant for a child of 5. After a split, losing the first ball brought in a new one while the other was still in play. The fireworks for a win played behind the dark end screen and could barely be seen. And the computer's bumper no longer gets faster: it always lines up with the ball, so a speed of its own meant nothing. Everything else in version 2 stays as it is, with the ball's speed going up in equal levels every 20 seconds, as the owner decided on 2026-12-28.

## Done when
- The ball's pace is the same on every screen: at the start of a game it takes about 3 seconds to cross the height of the play area, whether the screen refreshes 60, 90 or 120 times a second.
- While a ball is still in play, no new ball starts; once none is left and the player has lives, one new ball starts.
- When the player wins, the fireworks are drawn in front of the end screen, in full brightness, and the score and the Play Again button can still be read and used.
- The computer's bumper has no speed that changes with time: from the start of a game to its end it lines up with the ball it tracks and returns it. This replaces version 2's rule that it gets faster.
