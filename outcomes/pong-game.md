# Pong Game

Personas: young child (age 5), casual desktop player
Repository: tjgionet/pong

A single-player Pong game designed for a 5-year-old. A ball travels from the top to the bottom of the screen. The human player controls a rectangular bumper at the bottom — by dragging a finger on Android or pressing the left/right arrow keys (or A/W keys) on desktop. The angle the ball bounces off the player's bumper ranges from -90° to 90° depending on where along the bumper it lands, with 0° straight back from the centre. The computer controls the top bumper and always returns the ball, becoming progressively harder to beat over time (faster, more accurate). Every 30 seconds a new obstacle enters the court and stays until the end; obstacles can deflect the ball in a random direction, increase its speed, or — only from 90 seconds onward — split it into a maximum of 2 balls. The player has 3 lives; each ball that passes the player's bumper costs one life. Losing all 3 ends the game early. The game ends at 2 minutes with a fireworks animation displayed on screen. The score is the number of whole seconds survived.

## Done when
- On Android, dragging a finger left or right moves the player bumper smoothly across the bottom of the screen
- On desktop, pressing the left/right arrow keys or A/D keys moves the player bumper left and right
- The ball launches from the top of the screen and travels toward the player's bumper
- The ball bounces off the player's bumper at an angle between -90° and 90° relative to vertical, determined by where it strikes the bumper
- The computer bumper at the top always returns the ball and becomes measurably faster or more accurate as time progresses
- A new obstacle appears on the court every 30 seconds and remains until the game ends
- Obstacles cause at least one of: random direction change, speed increase, or ball split
- A ball split (maximum 2 balls total) only occurs at 90 seconds or later
- The player starts with 3 lives; each ball that passes the player's bumper removes one life
- The game ends immediately when the player loses all 3 lives, displaying the final score
- The game ends automatically at 2 minutes with a fireworks animation displayed on screen
- The score displayed is the number of whole seconds the player survived
