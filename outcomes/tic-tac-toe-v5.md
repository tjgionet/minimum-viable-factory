# Tic Tac Toe for Kids, v5: the robot's turn can be seen

Personas: young children (around age 5) who cannot read yet, children who cannot tell red from blue, children playing on a phone
Repository: tjgionet/tictactoe

The factory's design review of v4 (2026-12-22) found that the robot's turn is never seen: the robot answers in a fifth of a second, so the turn indicator shows the robot too briefly to notice. The owner decided that the robot's turn lasts about one second.

## Done when
- After the child places a mark, the robot places its mark about one second later (between 0.8 and 1.2 seconds), not sooner
- For that whole second the turn indicator shows the robot's picture and mark, and taps on the board do nothing
- Everything version 4, version 3, version 2 and version 1 do still works
