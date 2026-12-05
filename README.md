# LeRobot Launch Lab — A Simple Guide

**Made by Ahimbisbwe Paul, Pearl Labs, Uganda.**

---

## What is this?

Launch Lab is a friendly helper app for setting up a real robot arm (the SO-101) and
teaching it to do tasks — without needing to memorize or type long, complicated
commands in a computer terminal.

Every step (finding your robot's plugs, calibrating the joints, recording
demonstrations, training and running a model) is a page in your browser with clear
buttons and live feedback from the arm.

## Where this started

Setting up a robot arm the normal way means typing many long commands into a
terminal, in exactly the right order, with no mistakes. That's hard for someone doing
it for the very first time. Launch Lab was built to turn that whole process into
something anyone can follow — click, read, do what it says, click next. It now works
like Hugging Face's LeLab: the app talks to LeRobot directly, so there are no prompts
to answer in a terminal.

## What you need before you start

- A computer running **Windows, Linux, or macOS**.
- The **SO-101 robot arm** (both the arm that moves on its own, called the
  *follower*, and the arm you move by hand to control it, called the *leader*).
- A USB cable to connect the robot to your computer.
- An internet connection (needed the first time, to download everything).
- **At least 15 GB of free disk space.** The app itself is small, but it downloads
  some heavy tools it depends on (things like PyTorch, used for AI) which take up
  several gigabytes. Give yourself 15 GB to be safe — more if you plan to train your
  own AI models later, since those also need space.

## How to open it

![Open Launch Lab entry page](docs/screenshots/open-launch-lab.png)

1. Go to this web page: **https://pearllelab.web.app**
2. It will show you one command to copy.
   - **Mac or Linux:** open a program called "Terminal", paste the command, press
     Enter.
   - **Windows:** open "PowerShell", paste the command, press Enter.
3. Wait for it to finish. The first time, this takes a while because it's downloading
   everything it needs — this is normal, just be patient.
4. When it's done, the app opens automatically in your web browser.

You only need to do this download once. After that, open a terminal (PowerShell on
Windows) and type:

```
PearllerobotApp
```

It opens the app straight away, with nothing to download. If the app is already
running, it just brings it up in your browser again. To update the app later, run the
command from the web page again (close the app's window first).

## How to use it

Everything happens in the browser, with no keyboard prompts and no terminal to type
into. The top bar holds the arm you are working with; the dock at the bottom walks the
loop from left to right: **Bench, Setup, Drive, Data, Train, Models**. The Bench shows a
live 3D model of the arm and tells you the next step.

1. **Pick your arm.** Use the arm switcher in the top bar to choose an arm or name a new
   one. Each arm remembers its leader and follower ports, calibration and cameras.
2. **Set it up.** Open **Setup**. Choose Leader or Follower and its port (**Find** works
   out which USB port is which arm).
   - **Motor IDs** (once per new arm): Launch Lab first reads the motors on the cable.
     If they already answer at their IDs, it marks them done and you go straight to
     calibrating. Otherwise, plug in one motor at a time, starting at the gripper, and
     press the button. The 3D arm lights up the motor to plug in next. If
     a motor isn't found, fix the cable and retry that motor; the ones already done
     stay done.
   - **Calibrate**: put the arm in the middle of its range, start, move every joint
     end to end while the range bars fill, then save. Do the leader, then the follower.
3. **Drive.** Move the leader arm by hand and the follower copies you. The 3D arm
   follows live, with joint angles and camera feeds beside it. To drive another way,
   press **Method** at the end of the dock (see below).
4. **Record.** In **Data**, press **Record new**, name the dataset, describe the task and
   record episodes. You can end an episode early or re-record it.
5. **Browse.** Open any dataset to watch its episodes camera by camera, see the joint
   motion trace, replay an episode on the arm, fix task names, merge datasets or
   upload to the Hugging Face Hub. **Download** saves the whole dataset as one `.zip`.
6. **Train.** Choose a dataset and a policy (ACT, Diffusion, SmolVLA, Pi0 and more) and
   watch the logs and loss curve live. Training runs on this computer.
7. **Run your model.** In **Models**, press play on a trained checkpoint and let it
   drive the follower arm. Turn on **Let me correct it** to pause the model when it goes
   wrong and show the right move with the leader arm; those corrections are saved as a
   dataset you can train on. The download button next to play saves the chosen
   checkpoint as a `.zip`. Unzipped, it's the trained model: bring it into another
   computer's Launch Lab with **Import model**. Models trained in the cloud are saved
   from their Hugging Face page.
8. **Community.** The people icon in the top bar opens the Pearl Labs community: shared
   datasets you can add to your own with one press, and discussions. Sign in with Google
   to share or post.

### Ways to drive the arm

**Method** in the dock sets how Drive and recording move the follower. Every method
records the same state, action, camera and task data, so datasets mix freely.

| Method | What you do | Needs |
| --- | --- | --- |
| Leader arm | Move the leader by hand | Both arms set up |
| Keyboard | Hold a key: the top-row key raises a joint, the key below lowers it. Space stops | Follower |
| Gamepad | Sticks, D-pad and triggers. Test each axis with driving off first | Follower, a gamepad |
| On-screen controls | Sliders and hold buttons, touch friendly | Follower |
| Phone | Scan a pairing code on a phone on the same Wi-Fi | Follower |
| Scripted moves | Save poses, play them back in order or on repeat | Follower |

Without the leader arm the follower moves at a capped speed (35% to start), stays
inside its calibrated range, never takes a big step at once, and stops on its own if
the controls go quiet, for example a released key, a closed tab or lost Wi-Fi.

Hand-guiding the SO-101, VR tracking and simulation are listed in the menu with the
reason they aren't offered: the SO-101's geared servos shouldn't be forced by hand, VR
needs extra hardware and an arm solver, and simulated data has to be converted first.

New to it? Press **Tour** in the top bar for a guided walkthrough.

## If something goes wrong

Each page explains what failed and what to do next, for example "reconnect the USB
cable" or "close anything else using the serial port". The window that is running
Launch Lab also prints the full log, which is the most useful thing to share when
asking for help.

## For developers

- The UI lives in `launch-lab-ui/` (React, Vite, Tailwind). `npm run build` writes the
  bundle into `src/lerobot/robots/launch_lab/static/`, which the Python server serves
  and Firebase Hosting publishes as the landing page.
- `lerobot-launch-lab --dev` runs the Vite dev server on :8080 with an auto-reloading API
  on :8000.
- The community uses Firebase project `pearllelab`: Firestore for listings and
  discussions, Cloud Storage for dataset zips, Google sign-in. Rules are in
  `firestore.rules` and `storage.rules`; publish them with
  `firebase deploy --only firestore:rules,storage`.
- The server and its features are ported from LeLab (Apache-2.0) onto the LeRobot
  bundled in this repo. Tests: `pytest tests/launch_lab`; UI tests: `npx vitest run`.

---

*Launch Lab — built to make robotics setup something anyone can do, not just
engineers.*
