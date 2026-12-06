# Higgsfield prompts: the tub checkout video

Goal: replace the drawn tub in the checkout prototype with photoreal video, without changing the design.
Prototype: https://claude.ai/artifact/25meHabcqmKnhw3BoE8Pd6

## How the video and the app fit together

The video supplies the **look** of the tub. The app keeps everything that must respond to the user:
the four strength dots, the mg number, the Pay pill, the headline, the room darkening, the impact shake,
and the fade home. So:

- The tub's lid in every clip is **blank**: no text, no dots, no logo. The app draws its printing on top.
- The tub must sit **exactly** where the prototype puts it, so the app's printing lines up.
  Use `start-frame-rest.png` as the start frame (image-to-video) for clips 1 and 2.
- The camera never moves in any clip. All motion belongs to the tub.

## Shared description (paste at the start of every prompt)

> A plain white, matte plastic round tub, like a nicotine pouch tin with no branding: a short, wide cylinder,
> its depth one third of its diameter. The lid is a flat circular face with a thin raised outer rim and a very
> slightly recessed centre. No text, no logos, no labels, no markings of any kind.
> It floats face-on to the camera, lid facing the viewer, centred left to right. The tub is slightly wider than
> the frame and its centre sits exactly on the bottom edge of the frame, so only the upper half of the lid is visible.
> Setting: a seamless white photographic infinity cove. A bright, softly lit wall curves into a slightly darker
> floor at about 60% of the frame height, with no visible horizon line. The white has a very faint cool mint tint.
> Lighting: soft, diffuse key light from above and in front; the lid is the brightest object in the frame;
> a soft shadow beneath the tub. Clean, calm, clinical product photography. Locked-off camera, 9:16 vertical.

## Negative prompt (use with every clip)

> text, letters, numbers, logo, brand, label, sticker, print on lid, hands, people, extra objects, props,
> camera movement, camera shake, zoom, dolly, pan, colour cast, warm tones, coloured background, dark background,
> visible horizon line, harsh shadows, reflections of studio equipment, bounce, wobble, cartoon, illustration, 3D render look


## Settings for Higgsfield (checked against your account's model list)

Your workspace has **10 credits on the free plan**. Video costs credits per generation, so spend them on the
riskiest clip first (clip 2, the kick) at a low resolution, and only upscale or generate the others once it works.
For every clip: **audio off** (the app has its own sound), **aspect ratio 9:16**.

| Clip | Model | Media to upload | Settings |
|---|---|---|---|
| 2. Kick (do first) | **FLUX 3 Video** | start_image `kick-keyframes/kick-00-lid.png`; image_references (in order) `kick-01-tilt-45.png`, `kick-02-wall-90.png`, `kick-03-base-180.png`; end_image `kick-04-wall-270.png` | 5 s, 720p, generate_audio off |
| 1. Rest loop | **MAGI-2** | start_image and end_image both `start-frame-rest.png` (same frame at both ends makes it loop) | 5 s, generate_audio off, set a seed so you can repeat it |
| 3. Rot | **FLUX 3 Video** (or MAGI-2) | start_image `start-frame-rest.png`; end_image `start-frame-rotted.png` | 5 s, 720p, generate_audio off |

Why these models: FLUX 3 Video is the only one listed that takes **in-between keyframes**, which pins the flip's
rotation direction, axis and path to the prototype's exact frames, where video models usually go wrong.
MAGI-2 takes a first and last frame, which is all the loop and the rot need.

**About the kick keyframes:** they are rendered from the prototype at 0 s, 0.48 s (45 degrees), 0.72 s (90 degrees),
1.10 s (180 degrees) and 1.4 s (270 degrees). The prototype draws the tub's side wall in grey bands; add this line
to the kick prompt: *"The side wall is the same smooth white plastic as the lid; ignore the grey banding in the
reference frames."*

---

## Clip 1: the tub at rest (idle loop)

- **Start frame:** `start-frame-rest.png`
- **Length:** 5 s, to be used as a seamless loop
- **Prompt (after the shared description):**

> The tub hangs almost perfectly still in the air. Over five seconds it drifts upward by about one percent of its
> diameter and settles back to exactly where it started, so the first and last frames match for a seamless loop.
> The light stays constant. Nothing else moves.

Used for: the Decide stage (the lid printing, waiting loop and room darkening are drawn by the app on top).

---

## Clip 2: the kick (the flip away)

- **Start frame:** `start-frame-rest.png`
- **Length:** generate at 5 s; it is retimed to 1.4 s in editing (see note)
- **Prompt (after the shared description):**

> The tub rotates backwards about a horizontal axis through its centre: the top edge tips away from the camera and
> the bottom edge comes towards it. It turns exactly 270 degrees in one continuous motion. At the same time it rises
> and travels away from the camera, deep into the cove. The motion starts from rest and accelerates continuously
> until the end, with no slowing down. The faces seen in order: the lid, then the curved side wall, then the base,
> then the side wall again. By the end it is about one seventh of its starting size, centred just above the middle
> of the frame, seen slightly from below. A faint soft shadow on the floor stays beneath it, shrinking and fading as
> it rises. Camera locked off.

**Retiming note:** video models handle a slow, even move more reliably than a 1.4-second throw. Generate the motion
across the whole clip, then in editing speed it up to 1.4 s with a speed ramp that starts slow and finishes fast
(the prototype's curve is "slow start, fast finish": cubic-bezier 0.42, 0, 1, 1). The app fades the tub out from
0.95 s to 1.3 s, so the final frames do not need to be perfect.

**Check before accepting:** the rotation axis is horizontal through the tub's centre (not its edge); it turns
backwards (top away), not forwards; it turns 270 degrees, not 180 or 360; the camera does not move.

---

## Clip 3: the rot (decay, for scrubbing)

- **Start frame:** `start-frame-rest.png`; **end frame (if the tool takes one):** `start-frame-rotted.png`
- **Length:** 5 s, steady and even from start to finish
- **Prompt (after the shared description):**

> The tub does not move and the camera does not move. Over five seconds, at an even pace, the white plastic slowly
> decays: it yellows to a dull cream, brown stains bloom and spread across the upper half of the lid, grime gathers
> along the rim, and in the final second fine hairline cracks form in the lid's surface. The background and lighting
> stay exactly the same throughout. The decay is evenly paced so any frame can be used as an in-between state.

Used for: the second lap of the waiting loop (17 to 50 mg). The app does not play this clip; it **scrubs** it,
showing the frame that matches the current strength, so the rot follows the strength exactly and reverses when the
strength drains after paying.

---

## After generating

Send the clips back and I will:
1. place clip 1 behind the app's printing and line it up with the dots, number and Pay pill;
2. swap the drawn flip for clip 2, retimed to the locked 1.4 s curve;
3. connect clip 3 to the strength value so the rot is scrubbed live.

If a clip drifts from the reference frame (tub too small, axis wrong, camera moving), regenerate it rather than
fixing it in the app, because the app's printing depends on the tub's exact position.
