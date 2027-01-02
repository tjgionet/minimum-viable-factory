# Resonance Guide

Personas: chanters, session facilitator
Repository: tjgionet/positive-feedback

The Resonance Guide runs on a Raspberry Pi in the hall, and the facilitator runs it from a phone. It needs no screen, no computer and no internet there. It can play through a Bluetooth speaker as well as by cable. What the web app already promises about the tone stays as it is, with one exception: when the speaker drops out, silence comes at once and not over the fade time. Everything that is not a promise, such as colours, layout and the starting value of each setting, may change whenever it works better.

## Done when
- When the Pi starts, the guide is ready by itself, unlocked and silent, with the speaker it used before
- From the phone the facilitator can lock, unlock and change every setting, also while the tone plays, and what they set stays set
- The phone shows what the guide is really doing; if a press is not done, or the speaker is gone, it says so
- When phones disagree, the last press wins, and every phone shows the result
- When the phone sleeps, leaves or loses its connection, the guide goes on as it was
- Nobody can control the guide, or see what it hears, without the PIN
- Where the Pi finds no Wi-Fi it knows, it makes its own, with a password, and the phone works the same on it
- The guide still answers the phone after a session of an hour
- A Bluetooth speaker is found, paired and chosen on the phone, with no computer, and is remembered
- When the speaker drops out there is silence, from every output, until it is confirmed back; then the tone fades in, at the volume it had
- When the speaker is gone for 5 minutes while the guide is locked, the guide unlocks itself
- The guide listens only with the room's microphone, never the speaker's
- When the microphone is unplugged while the guide is locked, the guide unlocks itself, and the phone says why

## Promises
Starts from: the product as it is: the owner tried the Raspberry Pi version on the branch phone-trial of tjgionet/positive-feedback, and said "this works great i like it with my new settings" (2026-12-31), "much better no crackling and follows well", "these current settings are great" and "volume is good on return and the find a speaker looks great!" (2027-01-01). That version is to be kept, not built again.

- 1: one of the eight the owner called "all important facts"; they unplugged the Pi and "the guide and the ui came back automatically"
- 2: one of the eight; "sometimes settings aren't set and the ui reverts without maintaining the new set point"
- 3: one of the eight "important facts"
- 4: "Yes last press wins there will be only one phone controlling"
- 5: one of the eight "important facts"
- 6: one of the eight "important facts"
- 7: "Let's have the pi host its own AP"
- 8: "The longest session would be an hour"
- 9: "i would like to be able to choose /provision the bluetooth speaker from my phone so no computer is needed"
- 10: "if bluetooth drops out the pi goes silent until reconnection is confirmed"; it once "did come back louder on reconnection"
- 11: "let's unlock itself if the speaker drops in five minutes"
- 12: "how do we ensure that the mic is picked up rather than using the bluetooth device as a phone"; "Yes 12 is right"
- 13: "Quite right we unlock if the mic is unplugged"

## Map
- Lock: the phone; the 5 minutes without a speaker; losing the microphone
- Silence: unlocked, faded out, or the speaker gone
- Speaker: the one chosen on the phone, only while unlocked or while the present one is gone
- Volume: on the speaker or PA; a returning speaker gets the volume it had
- Settings: the phone; the last press wins; starting values are threshold -56 dB, start wait 4.5 s, wait before following 11 s, return wait 10 s, speed 81 cents a second, fade time 12 s, quiet wait 6 s
- Microphone: the room's; never one that belongs to a Bluetooth speaker
- Network: a known Wi-Fi if one is found when the Pi starts, otherwise the Pi's own
- What the phone says: what the guide reports, a press that was not done, and why the guide unlocked itself

## Settled
- The tone fades out over the fade time, but a speaker that drops out is silent at once. Decided: "if bluetooth drops out the pi goes silent until reconnection is confirmed"; the tone fades in again once it is back.
- With a return wait of 10 s and a fade of 12 s, voices stop a fade out only if they are back within about 2 s of its start. Decided: the owner chose both values, and called the settings great.
- Two phones may press at once. Decided: "last press wins there will be only one phone controlling".
- A speaker may stay away for good. Decided: the guide unlocks itself after 5 minutes.
- The microphone may be unplugged during a session. Decided: the guide unlocks itself.
Trial: the owner ran the Pi version from their phone on 2026-12-31 and 2027-01-01, at home and on the Pi's own network, with a cable and with a Bluetooth speaker; they tried the settings, restarts by unplugging, switching the speaker off and on, and finding a speaker
