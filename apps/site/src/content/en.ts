export const en = {
  lang: "en",
  meta: {
    title: "Crewlight: see which coding agent is waiting for you",
    description:
      "Crewlight puts every Claude Code and Codex session on your computer in one list, with the one that needs you on top. Free and open source.",
    imageAlt:
      "Crewlight listing five coding agents, with the one that waits for permission on top",
  },
  skip: "Skip to content",
  home: "Crewlight home",
  switchLanguage: { label: "中文", href: "/zh/", lang: "zh-CN" },
  nav: {
    label: "On this page",
    items: [
      { label: "The app", href: "#app" },
      { label: "Reliability", href: "#parallel" },
      { label: "Privacy", href: "#privacy" },
      { label: "Install", href: "#install" },
    ],
  },
  lamp: {
    on: "1 waiting",
    off: "None waiting",
  },
  hero: {
    titleOn: ["Five agents.", "One is waiting for you."],
    titleOff: ["Five agents.", "None of them needs you."],
    lead: "An agent that stops to ask for permission looks just like one that is still working, until you open its terminal. Crewlight puts every Claude Code and Codex session in one list and moves the one that needs you to the top.",
    install: "Install",
    source: "View source on GitHub",
    facts:
      "A free, open-source desktop app for Windows, macOS and Linux. Runs on your own computer, no account needed.",
  },
  board: {
    title: "Your sessions",
    note: "Sample sessions. Their status comes from Crewlight's real code, running in this page.",
    pause: "Pause",
    resume: "Resume",
    states: {
      waiting: "Waiting for your OK",
      using: "Using {tool}",
      working: "Working",
      stale: "No activity",
      ready: "Finished",
      failed: "Failed",
    },
  },
  terminal: {
    title: "Terminal of {id}",
    question: "{agent} wants to run",
    allow: "Allow",
    deny: "Deny",
    allowed: "Allowed. The command has run, and {id} is back at work.",
    denied: "Denied. {id} is back at work.",
    note: "You answer in the terminal. Crewlight tells you which one it is and never answers for you.",
    announceAsk: "{id} is waiting for you.",
  },
  app: {
    title: "One unanswered question, 25 minutes gone.",
    lead: "At 14:06 an agent asks whether it may run a migration. You are busy with another one. At 14:31 you switch back and find the question.",
    without: "Without Crewlight",
    with: "With Crewlight",
    working: "works",
    wait: "waits 25 minutes for you",
    waitShort: "waits 1 minute for you",
    timelineNote: "An example, not a measurement.",
    desktopAlt:
      "The Crewlight desktop app: a large amber band says that one session needs you, and the list below shows it first",
    desktop:
      "The desktop app lists every session in the order you should look at them: waiting for you, failed, gone quiet, working, finished.",
    companionAlt:
      "The Crewlight floating window, amber because a session needs you, with the four sessions listed below",
    companion:
      "The floating window stays above your editor. It is grey while everyone works and turns amber when someone needs you.",
    supportTitle: "Works with",
    support: [
      "Claude Code and Codex, through the hooks both of them document.",
      "17 more agents and editors as experiments, among them Gemini CLI, Cursor, Copilot CLI and OpenCode.",
      "Any other command, if you start it with {code}.",
    ],
    supportCode: "crewlight run -- <command>",
    supportLink: "What each integration can see",
  },
  parallel: {
    title:
      "Agents do several things at once, and that is how a question gets lost.",
    lead: "Claude Code runs tools in parallel. Suppose one of them asks for permission and another finishes a moment later. A tracker that shows the latest event now says the agent is working. The question is still on the screen, and since the agent is blocked, nothing will ever correct the list.",
    table: {
      caption: "What each method shows after every event",
      event: "What happens",
      read: "Read",
      bash: "Bash",
      lastEvent: "Latest event only",
      crewlight: "Crewlight",
      wrong: "wrong",
      events: [
        "Read starts",
        "Bash starts",
        "Bash asks for permission",
        "Read finishes",
        "You allow it, Bash finishes",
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
    lead: "Each lamp is one Claude Code session with up to three subagents in the background. It is lit if every question was shown for as long as it was open. Your browser is running this now, with Crewlight's own code and the random generator from its tests.",
    lastEvent: "Latest event only",
    lastEventNote: "This is how Crewlight v0.5.0 worked.",
    crewlight: "Crewlight today",
    crewlightNote: "The same events, tracked with the ledger.",
    count: "A question was lost in {missed} of {total} sessions",
    again: "Run 2,000 new sessions",
    running: "Running…",
    caveat:
      "The sessions are synthetic. They compare the two methods and cannot tell you how often this happens in your own work.",
  },
  crash: {
    title:
      "Force-kill Crewlight, restart it, and it still knows who was waiting.",
    lead: "An agent that waits for you is silent. A tracker that restarts empty would never hear of it again. So Crewlight saves each change before it confirms the event, and whatever happens while it is down waits on disk until it is back.",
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
    outputTitle: "What Crewlight keeps",
    dropped: "dropped",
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
    option: "Idea",
    reason: "Why not",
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
  install: {
    title: "Install",
    copy: "Copy",
    copied: "Copied",
    source: {
      title: "From source, on Windows, macOS or Linux",
      lead: "This is the version described on this page. It needs Git and Node.js 22 or newer.",
      steps: [
        {
          text: "Get it and build it.",
          code: "git clone https://github.com/QianQIUlp/Crewlight.git\ncd Crewlight\ncorepack enable\npnpm install --frozen-lockfile\npnpm build",
        },
        {
          text: "Print the hook settings for Claude Code and merge them into its settings file, keeping what is already there. The command tells you where the file is.",
          code: "node packages/cli/dist/index.js setup claude-code --print",
        },
        {
          text: "Open the desktop app and start the local service from there.",
          code: "pnpm desktop:dev",
        },
      ],
      claude: "Claude Code guide",
      codex: "Codex guide",
      undo: "To remove it, delete the hook settings you added, the folder you cloned and the saved state, which is in ~/.local/state/crewlight on Linux, ~/Library/Application Support/Crewlight/state on macOS and %LOCALAPPDATA%\\Crewlight\\state on Windows.",
    },
    windows: {
      title: "Windows installer",
      lead: "Version 0.5.0, a release candidate from August 2026, needs no Node.js. It does not yet include the parallel tracking and the crash recovery shown above.",
      warning:
        "The installer is not code-signed, so Windows warns that the publisher is unknown. Compare its checksum with the .sha256 file on the download page before you run it.",
      code: "Get-FileHash .\\crewlight-v0.5.0-windows-x64-installer.exe",
      action: "Download page of v0.5.0",
    },
  },
  fit: {
    title: "Is it for you?",
    goodTitle: "A good fit",
    good: [
      "You run several Claude Code or Codex sessions on one computer.",
      "You want to keep the terminal and editor you already use.",
      "You would rather check a tool's source than trust its website.",
    ],
    waitTitle: "Not a good fit yet",
    wait: [
      "You run one agent at a time. Its own notification is enough.",
      "You mainly use Codex with parallel tools. Codex does not report when a batch ends, so a tool starting at the same moment can still hide a question.",
      "You want the list to react the moment you approve. No agent reports the approval, so the entry stays until the command has ended.",
      "You need a signed installer, or an app in a language other than English.",
    ],
  },
  footer: {
    author: "Crewlight is written and maintained by {author}. MIT license.",
    links: {
      source: "Source",
      issues: "Report a problem",
      architecture: "Architecture",
      license: "License",
    },
    typeface:
      "Set in {typeface}, the typeface Airbus commissioned for cockpit screens.",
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
