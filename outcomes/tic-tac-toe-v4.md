# Tic Tac Toe for Kids, v4: no words anywhere a child looks

Personas: young children (around age 5) who cannot read yet, children who cannot tell red from blue, children playing on a phone
Repository: tjgionet/tictactoe

Version 3 removed the words a child had to read during play, but the factory's design review of it (2026-12-22) found words still shown before the first move and after the game ends: "Tap a square to start!", the result message, and "Play Again". It also found a link symbol a child cannot interpret between the player pairs, a turn indicator that is easy to miss and does not show the robot's turn, and a winning line marked by colour alone. Version 4 removes the remaining visible words and keeps every v3, v2 and v1 behaviour.

## Done when
- The game's title ("Tic Tac Toe") is the one exception: it is for adults and stays as words (owner, 2026-12-23)
- Before the first move, the invitation to start shows no words: a picture or motion (such as a hand pointing at a square) invites the child to tap; words may remain for screen readers only, not visible
- After a game ends, the result (the child won, the robot won, or a draw) is shown by pictures with no visible words; words may remain for screen readers only
- The play-again button shows no visible words: a picture (such as a replay arrow) alone tells the child it starts a new game; its accessible name may keep words
- The panel pairing each player with their mark shows no symbol between the pairs that a child must interpret (no link, "vs" or "="); each player's picture sits right beside their own mark, and the two pairs are clearly separate
- The turn indicator shows whose turn it is, the child's or the robot's, and changes when the turn changes; it stands out from the other panels by size, border or background, and never by colour alone
- The three squares of a winning line are marked by something other than colour, such as a line drawn through them or the squares growing
- The result message and the play-again button never share a colour, and differ in shape as well
- Everything version 3, version 2 and version 1 do still works
