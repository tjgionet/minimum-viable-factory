# Tic Tac Toe for Kids, v6: the board shows it is waiting for the robot

Personas: young children (around age 5) who cannot read yet, children who cannot tell red from blue, children playing on a phone
Repository: tjgionet/tictactoe

The factory's design review of v5 (2026-12-22) found that during the robot's turn, which lasts about one second, the board looks exactly as it does on the child's turn: taps are ignored, but nothing shows that the board is waiting. The owner picked this up as v6.

## Done when
- During the robot's turn, the empty squares look visibly different from how they look on the child's turn, by more than colour alone (for example dimmed and without their raised, tappable look)
- As soon as the robot has placed its mark, the empty squares look tappable again
- Everything version 5, version 4, version 3, version 2 and version 1 do still works
