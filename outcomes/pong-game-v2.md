# Pong Game v2

Personas: child aged 5 and up, Android phone user, desktop user
Repository: tjgionet/pong

A single-player Pong game playable on Android (finger drag to move) or desktop (left/right arrow keys or A/D). The player's bumper sits at the bottom; the computer's bumper at the top returns every ball automatically. The ball starts at the top and travels downward, bouncing off the player's bumper at up to 70° either side of straight back depending on where it lands. Both the ball and the computer's bumper speed up steadily over 2 minutes. A new obstacle appears every 30 seconds and remains until the game ends; hitting an obstacle sends the ball in a random direction, speeds it up, or — only from 90 seconds onward — splits it into two, with never more than 2 balls in play at once. The player has 3 lives and loses one for each ball that gets past their bumper; losing all 3 ends the game immediately and shows the final score without fireworks. Surviving the full 2 minutes ends the game with a fireworks celebration and the final score. The score is the number of whole seconds survived.

## Done when
- On Android, dragging a finger left or right moves the player's bumper in that direction.
- On desktop, pressing the left/right arrow keys or A/D moves the player's bumper in that direction.
- The ball starts at the top of the play area and travels downward at the start of each game.
- The ball bounces off the player's bumper at an angle of up to 70° either side of straight back, with the angle determined by where on the bumper the ball hits.
- The computer's bumper at the top returns every ball without missing.
- The ball's speed increases steadily from the start until 2 minutes have elapsed.
- The computer's bumper speed increases steadily from the start until 2 minutes have elapsed.
- A new obstacle appears in the play area at 30 seconds, 60 seconds, and 90 seconds, and each obstacle remains visible until the game ends.
- Hitting an obstacle causes one of: the ball moving in a random direction, the ball speeding up, or (only at 90 seconds or later) the ball splitting into a second ball.
- There are never more than 2 balls in play at the same time.
- The player starts each game with 3 lives and loses exactly one life for each ball that passes their bumper.
- When the player's third life is lost the game ends immediately, shows the final score, and displays no fireworks.
- When the player survives for 2 full minutes the game ends, shows the final score, and displays a fireworks animation.
- The score displayed is the number of whole seconds the player survived.
