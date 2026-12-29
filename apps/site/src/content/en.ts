export const en = {
  lang: "en",
  meta: {
    title: "Crewlight: see which coding agent is waiting for you",
    description:
      "Crewlight puts every Claude Code and Codex session on your computer in one list, with the one that needs you on top. Free and open source.",
    imageAlt:
      "Five terminals with coding agents, and Crewlight's small window, which names the one that waits for you",
  },
  skip: "Skip to content",
  home: "Crewlight home",
  switchLanguage: { label: "中文", href: "/zh/", lang: "zh-CN" },
  nav: {
    label: "On this page",
    items: [
      { label: "Try it", href: "#app" },
      { label: "Reliability", href: "#parallel" },
      { label: "Privacy", href: "#privacy" },
      { label: "Install", href: "#install" },
    ],
  },
  hero: {
    titleOn: ["Five agents. ", "One is waiting for you."],
    titleOff: ["Five agents. ", "None of them needs you."],
    lead: "An agent that stops to ask for permission looks just like one that is still working, until you open its terminal. Crewlight puts every Claude Code and Codex session in one list and moves the one that needs you to the top.",
    install: "Install",
    source: "View source on GitHub",
    facts:
      "A free, open-source desktop app for Windows, macOS and Linux. Runs on your own computer, no account needed.",
  },
  stage: {
    label: "Five terminals",
    find: "One of these terminals has stopped and is waiting for you. Click it.",
    wrong: "{id} is still working. Keep looking.",
    found:
      "Yes, {id}. That took you {seconds} seconds. From now on, a glance at the small window will do.",
    reveal: "It is {id}. With Crewlight open, the small window lights up.",
    waiting: "{id} is waiting for you. Answer in its terminal.",
    answered:
      "{id} is back at work. The light goes out when the command has ended.",
    calm: "Everyone is working. Nothing for you to do.",
    invitation: "Crewlight is not open",
    turnOn: "Open Crewlight",
    turnOff: "Close it and search again",
    pause: "Pause",
    resume: "Resume",
    companion: "Crewlight's floating window",
    note: "The terminals show sample work. The small window is the real Crewlight, running in this page from its own source code.",
  },
  morning: {
    look: [
      "Check your terminals every {every},",
      "and five agents spend {total} of the morning waiting.",
    ],
    told: [
      "Let Crewlight tell you,",
      "and five agents spend only {total} of the morning waiting.",
    ],
    lead: "Lit means that an agent has stopped and waits for you. The vertical lines are your looks at the terminals. Drag the first one.",
    every: "{n} minutes",
    hours: "{h} h {m} min",
    minutes: "{m} minutes",
    drag: "Time between two looks at the terminals",
    tell: "Let Crewlight tell me",
    back: "Check them myself",
    from: "9:00",
    to: "12:00",
    note: "A sample morning, not a measurement. The time is the sum over five agents. With Crewlight, it assumes that you answer within a minute.",
  },
  app: {
    title: "This\u00a0is the real\u00a0app. Click\u00a0around.",
    lead: "This window runs the desktop app's own source code. The menu, the details and the dark theme all work.",
    act: "Let an agent {ask}, {fail} or {finish}, or {allow}, and watch the list sort itself.",
    ask: "stop and ask",
    fail: "fail",
    finish: "finish",
    allow: "approve in the terminal",
    pause: "Pause",
    resume: "Resume",
    desktop: "The Crewlight desktop app",
    companion: "Crewlight's floating window",
    order:
      "The list has the order in which you should look at it: waiting for you, failed, gone quiet, working, finished.",
    small:
      "The main window needs more room than this screen has, so this is the floating one. Open the page on a computer to try the whole app.",
    support: [
      "Works with Claude Code and Codex, through the hooks both of them document.",
      "Supports 17 more agents and editors as experiments, among them Gemini CLI, Cursor, Copilot CLI and OpenCode.",
      "Watches any other command that you start with {code}.",
    ],
    supportCode: "crewlight run -- <command>",
    supportLink: "What each integration can see",
  },
  parallel: {
    title:
      "Agents do several things at once, and that is how a question gets lost.",
    lead: "Claude Code runs tools in parallel. Suppose one of them asks for permission and another finishes a moment later. A tracker that shows the latest event now says the agent is working. The question is still on the screen, and since the agent is blocked, nothing will ever correct the list.",
    demo: {
      label: "Time",
      play: "Play",
      allow: "Approve the command",
      again: "Watch again",
      lastEvent: "Latest event only",
      crewlight: "Crewlight",
      wrong: "Wrong, the question is still open",
      ledger: "Ledger",
      open: "open",
      suspect: "open, may be asking",
      closed: "ended",
      queued: "not started",
      asking: "question open",
      events: [
        "Read starts",
        "Bash starts",
        "Bash asks for permission",
        "Read finishes",
        "You approved it, and Bash has finished",
      ],
      statuses: {
        using_tool: "Using a tool",
        waiting_permission: "Waiting for you",
        running: "Working",
      },
    },
    mechanism:
      "Crewlight keeps a ledger of the tool calls each agent has open and of the ones that may have asked. The question stays on the list until all of those have ended.",
    decision: "How the ledger works",
    test: "The test",
  },
  wall: {
    title: "2,000 random sessions without losing a question",
    lead: "Each lamp is one Claude Code session with up to three subagents in the background. It is lit if every question was shown for as long as it was open. Your browser is running this now, with Crewlight's own code and the random generator from its tests. Click any lamp to see what happened in that session.",
    lastEvent: "Latest event only",
    lastEventNote: "This is how Crewlight v0.5.0 worked.",
    crewlight: "Crewlight today",
    crewlightNote: "The same events, tracked with the ledger.",
    count: "A question was lost in {missed} of {total} sessions",
    again: "Run 2,000 new sessions",
    running: "Running…",
    xray: {
      lost: "Session {n}: a question was open for {open} steps, and the latest event hid it for {missed}",
      kept: "Session {n}: a question was open for {open} steps, and both methods showed it",
      none: "Session {n}: no question",
      truth: "Question open",
      late: "Crewlight stays lit a little longer than the question is open. No agent reports your approval, so it waits until the command has ended.",
      next: "Next lost question",
    },
    caveat:
      "The sessions are synthetic. They compare the two methods and cannot tell you how often this happens in your own work.",
  },
  crash: {
    title:
      "Force-kill Crewlight, restart it, and it still knows who was waiting.",
    lead: "An agent that waits for you is silent, so a tracker that restarts empty would not hear of it again. Crewlight saves every event before it confirms it. Go ahead and kill it.",
    demo: {
      kill: "Force-kill Crewlight",
      restart: "Start Crewlight again",
      companion: "Crewlight's floating window, which you can kill and restart",
      up: "Running, and every event goes to the disk. Click the command to kill it.",
      down: "Crewlight is gone and the agents keep working. {n} events wait on the disk. Click the command to start it again.",
      back: "It is back. It was down for {seconds} seconds and has caught up on {n} events. Still waiting for you: {waiting}.",
      pause: "Pause",
      resume: "Resume",
    },
    transcriptTitle: "The same in a real terminal",
    steps: [
      {
        title: "Two agents, one of them waiting",
        lines: [
          { prompt: true, text: "crewlight status" },
          { lamp: true, text: "waiting_permission  /work/checkout-api" },
          { text: "running             /work/web-client" },
        ],
      },
      {
        title:
          "Crewlight is killed. Meanwhile web-client finishes, and its report is saved to disk.",
        lines: [
          { prompt: true, text: "kill -9 <pid of Crewlight>" },
          {
            text: "Crewlight ingest warning: the daemon did not respond, so the event was saved locally and will be replayed when the daemon runs.",
          },
        ],
      },
      {
        title:
          "After the restart it knows both: one has finished, one still waits.",
        lines: [
          { prompt: true, text: "crewlight status" },
          { text: "completed           /work/web-client" },
          { lamp: true, text: "waiting_permission  /work/checkout-api" },
        ],
      },
    ] as { title: string; lines: TranscriptLine[] }[],
    transcriptNote: "Real output, reduced to the status and folder columns.",
    facts: [
      "The test starts the real program, lets twelve agents send events at the same time, kills it with kill -9 and starts it again. Every event it had confirmed must be there. It does this four times per run.",
      "The one exception is a save that takes longer than 250 ms. Crewlight does not keep an agent waiting for a slow disk.",
      "Saving costs about 0.3 ms per event with a few sessions open and about 3 ms with 1,000, measured on one Linux machine.",
    ],
    decision: "How recovery works",
    test: "The test",
  },
  privacy: {
    title: "Your code and conversations are not kept.",
    lead: "Before every tool call, Claude Code hands its hooks the full request, including the file it is about to write. Crewlight's hook copies only the few fields it needs to show a status, then exits, and the rest is gone with it.",
    inputTitle: "What Claude Code sends",
    inputHint: "Write any secret here",
    inputNote: "What you type stays in this page.",
    outputTitle: "What Crewlight keeps",
    dropped: "dropped",
    start: "Write something and see whether this changes.",
    same: "You wrote {n} characters, and nothing here has changed.",
    different: "This has changed. That is a bug, please report it.",
    filter: "The code that does this",
    facts: [
      "Crewlight listens on your own machine only and refuses web pages that try to reach it. There is no cloud service.",
      "Unfinished sessions are saved to a local file with their status, folder, host, tool names and internal IDs. A session is deleted from the file when it ends, so there is no history.",
      "It reads your Claude Code and Codex settings to check the setup, and never writes to them. It cannot approve anything.",
      "Titles taken from your prompts are off. If you turn them on, the first 60 characters of a prompt are shown and never saved.",
    ],
  },
  decisions: {
    title: "Simpler ideas, and why they were dropped",
    rows: [
      {
        option: "Hide a question after a timeout",
        reason:
          "Someone who stepped away would come back to a list without it, and those are the people Crewlight is for.",
      },
      {
        option: "Match a question to its call by a hash of the command",
        reason:
          "Exact, but a short command can be guessed from its hash, and Crewlight promises not to use what is in a tool call.",
      },
      {
        option: "Let the hook retry until Crewlight is back",
        reason:
          "The agent waits for its hook, so every outage would slow the agent down.",
      },
      {
        option: "Save every few seconds",
        reason:
          "The last event before a crash is lost, and that is the one nobody repeats.",
      },
      {
        option: "A lock file against two instances",
        reason:
          "A killed process cannot remove it. The operating system does release a port, so the port is the lock.",
      },
      {
        option: "SQLite",
        reason:
          "Nothing here queries more than 1,000 small records, and a native package would complicate the single-file build.",
      },
    ],
    outro:
      "Every change runs through more than 1,000 tests on Linux, Windows and macOS, on both Intel and ARM Macs.",
    links: {
      architecture: "Architecture",
      ci: "Test runs on GitHub",
    },
  },
  fit: {
    sentence: "I run {count}, mostly\u00a0{agent}, on\u00a0{system}.",
    questions: {
      agent: "Your main agent",
      count: "How many at once",
      system: "Your system",
    },
    answers: {
      claude: "Claude Code",
      codex: "Codex",
      other: "something else",
      one: "one agent at a time",
      many: "several agents at once",
      windows: "Windows",
      mac: "a Mac",
      linux: "Linux",
    },
    notes: [
      {
        when: "one",
        text: "With one agent at a time, its own notification is enough. You do not need Crewlight.",
      },
      {
        when: "many claude",
        text: "A good fit. Claude Code has the most complete support.",
      },
      {
        when: "many codex",
        text: "A good fit, with one exception. Codex does not report when a batch of parallel tools has ended, so a tool that starts at the same moment can still hide a question.",
      },
      {
        when: "many other",
        text: "Worth a try. 17 more agents and editors are supported as experiments, and how much Crewlight can see differs between them.",
      },
      {
        when: "many windows",
        text: "Windows 11 is the supported system. The installer is not code-signed, so Windows shows a warning the first time.",
      },
      {
        when: "many mac",
        text: "macOS is a preview for now. You start it from source.",
      },
      {
        when: "many linux",
        text: "Linux is a preview for now. You start it from source.",
      },
      {
        when: "many",
        text: "After you approve something, its entry stays until the command has ended, because no agent reports the approval. The desktop app is in English only.",
      },
    ],
  },
  install: {
    title: "Install",
    copy: "Copy",
    copied: "Copied",
    source: {
      lead: "Start it from source to get the version described on this page. You need Git and Node.js 22 or newer.",
      build: "Get it and build it.",
      buildCode:
        "git clone https://github.com/QianQIUlp/Crewlight.git\ncd Crewlight\ncorepack enable\npnpm install --frozen-lockfile\npnpm build",
      agent: "Connect your agent.",
      claude: {
        text: "Merge the hook settings that this prints into Claude Code's settings file, and keep what is already there. The output tells you where the file is.",
        code: "node packages/cli/dist/index.js setup claude-code --print",
        guide: "Claude Code guide",
      },
      codex: {
        text: "Merge the hook settings that this prints into your Codex configuration, then trust them under /hooks in Codex.",
        code: "node packages/cli/dist/index.js setup codex-hooks --print",
        guide: "Codex guide",
      },
      other: {
        text: "Any command can be started this way. The 17 other tools are connected in different ways, which the integration guide describes.",
        code: "node packages/cli/dist/index.js run -- <command>",
        guide: "Integration guide",
      },
      open: "Open the desktop app and start the local service from there.",
      openCode: "pnpm desktop:dev",
    },
    undoTitle: "How to remove it",
    undo: "Delete the hook settings you added, the folder you cloned and the saved state, which is in ~/.local/state/crewlight on Linux, ~/Library/Application Support/Crewlight/state on macOS and %LOCALAPPDATA%\\Crewlight\\state on Windows.",
    windows: {
      title: "Without Git and Node.js",
      lead: "For Windows there is an installer of version 0.5.0, a release candidate from August 2026. It does not yet include the parallel tracking and the crash recovery shown above.",
      warning:
        "The installer is not code-signed, so Windows warns that the publisher is unknown. Compare its checksum with the .sha256 file on the download page before you run it.",
      code: "Get-FileHash .\\crewlight-v0.5.0-windows-x64-installer.exe",
      action: "Download page of v0.5.0",
    },
  },
  footer: {
    author: "Crewlight is written and maintained by {author}. MIT license.",
    links: {
      source: "Source",
      issues: "Report a problem",
      architecture: "Architecture",
      license: "License",
    },
  },
  notFound: {
    title: "There is no page at this address.",
    description: "The requested page does not exist.",
    home: "Go to the start page",
  },
};

export interface TranscriptLine {
  text: string;
  /** Typed by the user. */
  prompt?: boolean;
  /** This session waits for the user. */
  lamp?: boolean;
}
