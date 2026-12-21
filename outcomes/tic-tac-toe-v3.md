# Tic Tac Toe for Kids, v3: nothing to read during play

Personas: young children (around age 5) who cannot read yet, children who cannot tell red from blue, children playing on a phone
Repository: tjgionet/tictactoe

Version 2 made the game playable without help, but the factory's design review of it (2026-12-21) found words a child must still read: "Turn:", "vs" and "=". It also found that the panel showing which mark is the child's disappears once play starts, and a few things that are hard to see on a phone. Version 3 removes the remaining reading and keeps every v2 and v1 behaviour.

## Done when
- During play, whose turn it is is shown by a picture of the player (the child or the robot) with their mark, and no word must be read to understand it; the mark is shown once, not as a drawn shape beside the same letter
- Which mark is the child's and which is the robot's stays visible for the whole game, not only before the first move
- The panel showing who plays which mark uses pictures, not "vs" or "=", to pair each player with their mark
- A square the child has just tapped does not stay looking pressed or grey on a phone; every empty square looks equally tappable during play
- Filled squares are told apart by their mark's shape alone; any background tint is the same for X and O or absent
- On a phone-sized screen (375 by 667 px), the whole board and the play-again button fit without scrolling, before, during and after a game
- After a game ends, the play-again button looks different from the result message, in colour or shape, and is the most prominent control
- Everything version 2 and version 1 do still works
