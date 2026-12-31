# Resonance Guide

Personas: chanters, session facilitator
Repository: tjgionet/positive-feedback

A guide that helps people keep a single-pitch chant steady in a large resonant hall. It listens to the room, finds the pitch the voices hold, and plays that pitch quietly through the hall's speakers, so the chanters can come back to it. The people set the pitch and the guide helps them keep it. It is a web app, made so that it can later run on a Raspberry Pi. It starts from the version the owner tried and liked, and keeps it. Everything that is not a promise below, such as colours, layout and the starting value of each setting, may change whenever it works better.

## Done when
- The tone starts only once the room has held one clear pitch above the threshold for the start wait, and it plays that pitch
- The tone never jumps: it moves to a new pitch only after the voices have held it for the wait before following, and then no faster than the set speed; when voices return during a fade out (line 7), only the wait is skipped, never the speed
- The guide subtracts its own tone from what it hears, so only voices keep it going or move it
- The tone always fades in and out over the set fade time, starting from silence, and a fade out ends in silence unless returning voices interrupt it
- Outside a fade the tone plays at full output, and nothing in the app sets its volume
- When the room stays below the threshold, or has no clear pitch, for the quiet wait, the tone fades out
- If the voices hold one clear pitch above the threshold for the return wait while the tone is fading out, the fade stops, and the tone fades back up to full from the level it had reached and moves to that pitch at the set speed; the fade after unlocking is never interrupted
- Unlocked, the guide is silent and does not listen, until someone locks it again
- The threshold, the waits, the speed and the fade time can be changed in the app, also while the tone plays

## Promises
Starts from: a version the owner liked: the trial web page on the branch trial of tjgionet/positive-feedback; on 2026-12-31, after trying it, they said "I do like how it felt"

- 1: "a few seconds before committing sounds good", and talk before a session must not set it off
- 2: "Frequently changing the tone would be distracting as would big jumps in the frequency. Only smooth changes to support the meditative feel"; when voices return during a fade out, only the wait is skipped, never the speed
- 3: the guide must not follow its own tone or keep itself going after the voices stop; decided on 2026-12-31
- 4: "It should always fade in"; an abrupt start or stop would break the meditation; a fade out ends in silence unless returning voices interrupt it
- 5: "a fixed full volume all the time and the volume will be controlled on the pa"
- 6: "If the room goes silent the system should also fade out"
- 7: a fade out is always interruptible the moment a dominant pitch is found, even if it is the same pitch; the tone resumes from whatever level it had reached, not from silence; the fade after unlocking is never interrupted
- 8: "When unlocked it just sits dormant"
- 9: "Let's have all numbers configurable", because each hall, microphone and speaker differs

## Map
- Lock: the button in the app; losing the microphone unlocks it
- Tone's pitch: the pitch the voices held when it started; then a new pitch held for the wait before following, reached at the set speed; nothing else moves it
- Tone's level: 0 when silent, full when playing; only a fade changes it; a fade out may be interrupted and reversed from its current level
- Start of the tone: locked, silent, the room at or above the threshold, and one clear pitch for the start wait
- Fading out: unlocking (never interrupted), or the room below the threshold or without a clear pitch for the quiet wait
- Fade interrupted: voices hold one clear pitch above the threshold for the return wait while fading out; tone fades back up from current level; speed still applies to any pitch change
- What is heard: the microphone, without the guide's own tone
- Threshold: a setting in the app; starts at -50 dB
- Start wait: a setting; starts at 3 seconds
- Wait before following: a setting; starts at 7 seconds
- Return wait: a setting; starts at 1 second
- Speed: a setting; starts at 50 cents a second, so a semitone takes 2 seconds
- Fade time: a setting; starts at 3 seconds
- Quiet wait: a setting; starts at 6 seconds

## Settled
- The guide hears its own tone, which could keep it playing after the voices stop, or make it follow itself. Decided: it subtracts its own tone from what it hears, so only voices keep it going or move it.
- The room may be loud with no clear pitch. Decided: the tone fades out, after the same wait as for quiet.
- Chanters stop to breathe. Decided: the tone fades out only after 6 seconds of quiet.
- At the set speed a move of an octave takes 24 seconds at 50 cents/s. Decided: it always moves slowly and smoothly, however far it has to go.
- A fade out may be interrupted by returning voices, even if the pitch is the same as before. Decided: the tone stops fading and fades back up from its current level; the speed still applies to any pitch change; the fade after unlocking is never interrupted.
- The threshold may be changed while the tone plays. Decided: it counts at once, and a room that is then below it fades the tone out after the quiet wait.
- A threshold fits one microphone, speaker and hall. Decided: it is set in the app, and -50 dB is only where it starts.
- The Raspberry Pi, pairing with Bluetooth speakers, a lost Bluetooth connection, and control from a phone cannot be tried yet. Decided: the web app comes first, and those are the next outcome.
Trial: the owner used the trial page on 2026-12-31 and chose: threshold -50 dB, start wait 3 s, hold wait 7 s, glide 50 cents/s, fade 3 s, quiet wait 6 s, unclear pitch fades out, own tone ignored
