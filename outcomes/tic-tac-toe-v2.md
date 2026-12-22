# Tic Tac Toe for Kids, v2: a child can play without help

Personas: young children (around age 5) who cannot read yet, children who cannot tell red from blue
Repository: tjgionet/tictactoe

Version 1 works, but the factory's design reviewer found that a young child landing on it sees only a bare grid. Nothing says what the game is, what to tap, whose turn it is, or which mark is theirs. The marks are told apart mostly by colour, and a few words are hard for a child who cannot read yet. Version 2 makes the same game playable by a five-year-old with no adult explaining it, and keeps everything version 1 does.

## Done when
- The screen shows the game's name and a picture or short phrase inviting the child to tap a square, before the first move
- Before and during the game, the screen shows whose turn it is, with a picture and not only words
- Before the first move, the screen shows that the child plays X and the bot plays O
- Empty squares look like something to tap, for example raised or outlined, and stop looking tappable once the game is over
- X and O differ in shape, and each has enough contrast against its square to be seen at a glance; colour is never the only difference
- Every message and button a child needs uses words a five-year-old knows or has a picture beside it; "Bot" and "New Game" are replaced or pictured
- After a game ends, the button to play again is the most prominent thing on the screen after the result
- Everything version 1 does still works: a single tap starts a game, the child plays first, the bot answers at random, the result is announced, and a rematch takes one tap
