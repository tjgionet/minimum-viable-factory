# Resonance Guide

Personas: chanters, session facilitator
Repository: tjgionet/positive-feedback

A guide that helps people keep a single-pitch chant steady in a large resonant hall. It listens to the room, finds the pitch the voices hold, and plays that pitch quietly through the hall's speakers, so the chanters can come back to it. The people set the pitch and the guide helps them keep it. It is a web app, made so that it can later run on a Raspberry Pi. It starts from the version the owner tried and liked, and keeps it. Everything that is not a promise below, such as colours, layout and the starting value of each setting, may change whenever it works better.

## Done when
- The tone starts only once the room has held one clear pitch above the threshold for the start wait, and it plays that pitch
- The tone never jumps: it moves to a new pitch only after the voices have held it for the wait before following, and then no faster than the set speed
- The guide subtracts its own tone from what it hears, so only voices keep it going or move it
- The tone always fades in from silence and always fades out to silence, over the set fade time
- Outside a fade the tone plays at full output, and nothing in the app sets its volume
- When the room stays below the threshold, or has no clear pitch, for the quiet wait, the tone begins fading out
- If a dominant pitch is identified while the tone is fading out, the fade is interrupted and the tone moves to match that pitch from whatever level it had reached, then fades back up to full
- Unlocked, the guide is silent and does not listen, until someone locks it again
- The threshold, the waits, the speed and the fade time can be changed in the app, also while the tone plays

## Promises
Starts from: a version the owner liked: the trial web page on the branch trial of tjgionet/positive-feedback; on 2026-12-31, after trying it, they said "I like how it felt"

- 1: "a few seconds before committing sounds good", and talk before a session must not set it off
- 2: "Frequently changing the tone would be distracting as would big jumps in the frequency. Only smooth changes to support the meditative feel"
- 3: the guide must not chase its own tone; only voices keep it going or move it
- 4: "It should always fade in"; an abrupt start or stop would break the meditation
- 5: "a fixed full volume all the time and the volume will be controlled on the pa"
- 6: "If the room goes silent the system should also fade out"
- 7: a fade out can be interrupted the moment a dominant pitch is found, even the same one, so the tone resumes from wherever it was without dropping to silence unnecessarily
- 8: "When unlocked it just sits dormant"
- 9: "Let's have all numbers configurable", because each hall, microphone and speaker differs

## Map
- Lock: the button in the app; losing the microphone unlocks it
- Tone's pitch: the pitch the voices held when it started; then a new pitch held for the wait before following, reached at the set speed; nothing else moves it
- Tone's level: 0 when silent, full when playing; only a fade changes it; a fade out interrupted by a new dominant pitch resumes upward from whatever level it had reached
- Start of the tone: locked, silent, the room at or above the threshold, and one clear pitch for the start wait
- Fading out: unlocking, or the room below the threshold or without a clear pitch for the quiet wait
- Interrupting a fade out: a dominant pitch identified during a fade out stops the fade and the tone moves to match from its current level, then fades back to full
- What is heard: the microphone signal with the guide's own tone subtracted
- Threshold: a setting in the app; starts at -20 dB
- Start wait: a setting; starts at 3 seconds
- Wait before following: a setting; starts at 20 seconds
- Speed: a setting; starts at 5 cents a second, so a semitone takes 20 seconds
- Fade time: a setting; starts at 3 seconds
- Quiet wait: a setting; starts at 6 seconds

## Settled
- The guide hears its own tone, which could keep it playing after the voices stop, or make it follow itself. Decided: it subtracts its own tone from what it hears, and only voices keep it going or move it.
- The room may be loud with no clear pitch. Decided: the tone fades out, after the same quiet wait as for silence.
- Chanters stop to breathe. Decided: the tone fades out only after 6 seconds of quiet.
- At the set speed a move of an octave takes 4 minutes. Decided: it always moves slowly and smoothly, however far it has to go.
- A fade out may be interrupted by voices returning, whether on the same pitch or a new one. Decided: the fade is interrupted immediately, the tone moves to match the new pitch from whatever level it had reached, and fades back up to full from there.
- The threshold may be changed while the tone plays. Decided: it counts at once, and a room that is then below it fades the tone out after the quiet wait.
- A threshold fits one microphone, speaker and hall. Decided: it is set in the app, and -20 dB is only where it starts.
- The Raspberry Pi, pairing with Bluetooth speakers, a lost Bluetooth connection, and control from a phone cannot be tried yet. Decided: the web app comes first, and those are the next outcome.
Trial: the owner used the trial page on 2026-12-31 and chose in it a threshold of -20 dB, 3 seconds to start, 20 seconds before following, 5 cents a second, 3-second fades, 6 seconds of quiet, fading out when there is no clear pitch, and subtracting the guide's own tone from what it hears
