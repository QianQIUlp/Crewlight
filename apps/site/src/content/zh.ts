import type { en, TranscriptLine } from "./en";

/** The same shape with other words, so no text can stay untranslated. */
type Translated<T> = T extends string
  ? string
  : T extends readonly (infer Item)[]
    ? TranscriptLine extends Item
      ? TranscriptLine[]
      : Translated<Item>[]
    : { [Key in keyof T]: Translated<T[Key]> };

export type Copy = Translated<typeof en>;

export const zh: Copy = {
  lang: "zh-CN",
  meta: {
    title: "Crewlight：哪个编程 Agent 在等你，一眼就知道",
    description:
      "Crewlight 把你电脑上所有 Claude Code 和 Codex 会话收进一个列表，需要你的那个排在最前面。免费，开源。",
    imageAlt: "五个终端里各有一个编程 Agent，Crewlight 的小窗写着是谁在等你",
  },
  skip: "跳到正文",
  home: "Crewlight 首页",
  switchLanguage: { label: "English", href: "/", lang: "en" },
  nav: {
    label: "本页目录",
    items: [
      { label: "试用", href: "#app" },
      { label: "可靠性", href: "#parallel" },
      { label: "隐私", href: "#privacy" },
      { label: "安装", href: "#install" },
    ],
  },
  hero: {
    titleOn: ["五个 Agent，", "有一个在等你。"],
    titleOff: ["五个 Agent，", "都不用你管。"],
    lead: "Agent 停下来等你批准的时候，看上去跟还在干活一样，切到它的终端才会发现。Crewlight 把所有 Claude Code 和 Codex 会话收进一个列表，谁需要你，谁就排在最前面。",
    install: "安装",
    source: "在 GitHub 看源码",
    facts:
      "免费、开源的桌面应用，支持 Windows、macOS 和 Linux。只在你自己的电脑上运行，不用注册账号。",
  },
  stage: {
    label: "五个终端",
    find: "有一个终端停下来等你了。是哪个？点它。",
    wrong: "{id} 还在干活，再找找。",
    found:
      "就是 {id}，你找了 {seconds} 秒。以后不用找，看 Crewlight 的小窗就行。",
    reveal: "是 {id}。Crewlight 开着的话，它的小窗会亮起来。",
    waiting: "{id} 在等你。到它的终端里回答。",
    answered: "{id} 接着干活了。命令执行完，灯就灭。",
    calm: "都在干活，不用管。",
    invitation: "Crewlight 还没打开",
    turnOn: "打开 Crewlight",
    turnOff: "关掉它，再找一次",
    pause: "暂停",
    resume: "继续",
    companion: "Crewlight 悬浮窗",
    note: "终端里的内容是示例。小窗是真的 Crewlight，用它自己的源码在这个页面里运行。",
  },
  morning: {
    look: [
      "每 {every}看一次终端，",
      "五个 Agent 一上午\u200b一共白等 {total}。",
    ],
    told: ["有 Crewlight 提醒，", "五个 Agent 一上午\u200b一共只等 {total}。"],
    lead: "亮的部分是 Agent 停下来等你，竖线是你去看终端的时刻。拖动第一根竖线，换个频率试试。",
    every: "{n} 分钟",
    hours: "{h} 小时 {m} 分",
    minutes: "{m} 分钟",
    drag: "隔多久看一次终端",
    tell: "让 Crewlight 提醒我",
    back: "还是自己去看",
    from: "9:00",
    to: "12:00",
    note: "示例日程，不是实测数据。有 Crewlight 的时候，按你 1 分钟内回去回答来算。",
  },
  app: {
    title: "这就是真的应用，随便点。",
    lead: "这个窗口跑的就是桌面应用自己的源码，菜单、详情和深色主题都能用。",
    act: "让一个 Agent {ask}、{fail}、{finish}，或者去{allow}，看列表怎么排。",
    ask: "停下来提问",
    fail: "失败",
    finish: "干完",
    allow: "终端里批准",
    pause: "暂停",
    resume: "继续",
    desktop: "Crewlight 桌面应用",
    companion: "Crewlight 悬浮窗",
    order:
      "列表的顺序就是你该看的顺序：等你的、失败的、很久没动静的、正在运行的、已完成的。",
    small:
      "这个屏幕放不下主窗口，这里放的是悬浮窗。用电脑打开，能玩到完整的应用。",
    support: [
      "Claude Code 和 Codex，用的是它们官方文档里的 hooks。",
      "另外 17 种 Agent 和编辑器是实验性支持，包括 Gemini CLI、Cursor、Copilot CLI、OpenCode。",
      "其他任何命令，用 {code} 启动就行。",
    ],
    supportCode: "crewlight run -- <命令>",
    supportLink: "每种工具能看到哪些状态",
  },
  parallel: {
    title: "Agent 会同时做几件事，提问就是这样被盖掉的。",
    lead: "Claude Code 会并行调用工具。其中一个停下来问你能不能执行，另一个过一会儿正常结束。只看最新事件的话，列表就会显示「运行中」，而提问还留在终端里。Agent 卡在那里，不会再发消息，列表就一直错下去。",
    demo: {
      label: "时间",
      play: "播放",
      allow: "批准这个命令",
      again: "再看一遍",
      lastEvent: "只看最新事件",
      crewlight: "Crewlight",
      wrong: "错了，提问还开着",
      ledger: "账本",
      open: "没结束",
      suspect: "没结束，可能在提问",
      closed: "已结束",
      queued: "还没开始",
      asking: "提问开着",
      events: [
        "Read 开始",
        "Bash 开始",
        "Bash 请求批准",
        "Read 结束",
        "你批准了，Bash 执行完",
      ],
      statuses: {
        using_tool: "正在用工具",
        waiting_permission: "等你批准",
        running: "运行中",
      },
    },
    mechanism:
      "Crewlight 给每个 Agent 记一本账：哪些工具调用还没结束，这次提问可能来自其中哪几个。这几个全部结束之后，提问才会从列表里消失。",
    decision: "这本账怎么记",
    test: "测试代码",
  },
  wall: {
    title: "随机跑 2,000\u00a0段会话，Crewlight\u00a0一次提问\u200b都没丢",
    lead: "每盏灯是一段 Claude Code 会话，后台最多带三个子 Agent。从提问到回答，它一直显示着，灯就亮；中途丢过一次，灯就灭。现在就是你的浏览器在算，用的是 Crewlight 自己的代码和它测试里的随机生成器。点任意一盏灯，可以看那一段的经过。",
    lastEvent: "只看最新事件",
    lastEventNote: "Crewlight v0.5.0 就是这么做的。",
    crewlight: "现在的 Crewlight",
    crewlightNote: "事件完全相同，改用记账的办法。",
    count: "{total} 段会话里，{missed} 段丢过提问",
    again: "换 2,000 段新的再跑一遍",
    running: "正在跑…",
    xray: {
      lost: "第 {n} 段：提问开了 {open} 步，只看最新事件漏掉了 {missed} 步",
      kept: "第 {n} 段：提问开了 {open} 步，两种做法都显示了",
      none: "第 {n} 段：没有提问",
      truth: "提问开着",
      late: "Crewlight 会比提问多亮一会儿：没有哪个 Agent 会报告「已批准」，要等命令执行完才知道。",
      next: "下一段丢过提问的",
    },
    caveat:
      "会话是程序随机生成的，只能比较两种做法，说明不了你平时会遇到多少次。",
  },
  crash: {
    title: "强杀 Crewlight 再启动，它还记得谁在等你。",
    lead: "Agent 在等你的时候不会再发消息，所以重启后从零开始的工具，永远不会知道还有谁在等。Crewlight 每收到一个事件都先存盘，再确认。你可以亲手杀掉它。",
    demo: {
      kill: "强行杀掉 Crewlight",
      restart: "重新启动 Crewlight",
      companion: "Crewlight 悬浮窗，可以被强行杀掉再启动",
      up: "正在运行，每个事件都会写进磁盘。点这行命令，杀掉它。",
      down: "Crewlight 没了，Agent 还在干活，{n} 个事件在磁盘上排队。点这行命令，重新启动。",
      back: "回来了。停机 {seconds} 秒，期间的 {n} 个事件都补上了，{waiting} 还在等你。",
      pause: "暂停",
      resume: "继续",
    },
    transcriptTitle: "真实终端里的同一过程",
    steps: [
      {
        title: "两个 Agent，其中一个在等你",
        lines: [
          { prompt: true, text: "crewlight status" },
          { lamp: true, text: "waiting_permission  /work/checkout-api" },
          { text: "running             /work/web-client" },
        ],
      },
      {
        title: "Crewlight 被杀掉。web-client 随后干完了，消息先写进本地文件",
        lines: [
          { prompt: true, text: "kill -9 <Crewlight 的 pid>" },
          {
            text: "Crewlight ingest warning: the daemon did not respond, so the event was saved locally and will be replayed when the daemon runs.",
          },
        ],
      },
      {
        title: "重新启动，两件事它都知道：一个干完了，一个还在等",
        lines: [
          { prompt: true, text: "crewlight status" },
          { text: "completed           /work/web-client" },
          { lamp: true, text: "waiting_permission  /work/checkout-api" },
        ],
      },
    ],
    transcriptNote: "真实输出，只保留了状态和目录两列。",
    facts: [
      "测试启动真正的程序，让十二个 Agent 同时发事件，中途 kill -9，再启动。凡是它确认收到的事件，一个都不能少。每跑一次测试，这个过程重复四轮。",
      "唯一的例外：存盘超过 250 毫秒时，Crewlight 会先放行。磁盘再慢，也不该让 Agent 干等。",
      "开着几个会话时，存盘让每个事件多花约 0.3 毫秒；开到 1,000 个时约 3 毫秒。数据来自一台 Linux 机器。",
    ],
    decision: "恢复机制怎么设计的",
    test: "测试代码",
  },
  privacy: {
    title: "你的代码和对话，Crewlight 不留。",
    lead: "每次调用工具之前，Claude Code 都会把完整的请求交给 hook，连准备写进文件的内容也在里面。Crewlight 的 hook 只抄下判断状态要用的几个字段，然后就结束运行，其余内容跟着一起消失。",
    inputTitle: "Claude Code 发来的",
    inputHint: "在这里随便写点机密",
    inputNote: "你输入的文字只留在这个页面里。",
    outputTitle: "Crewlight 留下的",
    dropped: "已丢弃",
    start: "随便写点什么，看这里会不会变。",
    same: "你写了 {n} 个字，这里一个字都没变。",
    different: "这里变了。这是 bug，请告诉我们。",
    filter: "只取这几个字段的代码",
    facts: [
      "Crewlight 只监听本机，网页想偷偷访问会被拒绝。没有任何云端服务。",
      "没结束的会话会保存到本地文件，包括状态、目录、主机名、工具名和内部 ID。会话一结束就从文件里删掉，不留历史记录。",
      "它会读取 Claude Code 和 Codex 的设置来检查有没有接好，但从不改动。它也没有能力替你批准任何操作。",
      "用提示词当标题的功能默认关闭。打开之后只显示前 60 个字符，不会存盘。",
    ],
  },
  decisions: {
    title: "几个更简单的办法，为什么都没采用",
    rows: [
      {
        option: "提问超时就自动消失",
        reason:
          "人刚好走开的话，回来就看不到了，而这个工具正是给走开的人用的。",
      },
      {
        option: "用命令的哈希值判断是哪次调用在提问",
        reason:
          "对得很准，但短命令能从哈希值反推出来，而且 Crewlight 承诺过不用工具调用里的内容。",
      },
      {
        option: "让 hook 一直重试，直到 Crewlight 恢复",
        reason: "Agent 要等 hook 返回，Crewlight 一停，Agent 就跟着变慢。",
      },
      {
        option: "每隔几秒存一次盘",
        reason: "崩溃前的最后一个事件会丢，偏偏那一个没有人会重发。",
      },
      {
        option: "用锁文件防止同时开两个",
        reason:
          "被强行杀掉的进程没法删锁文件。端口会由操作系统收回，所以直接拿端口当锁。",
      },
      {
        option: "用 SQLite 存",
        reason:
          "最多 1,000 条小记录，用不上查询；加一个原生依赖，单文件打包反而更麻烦。",
      },
    ],
    outro:
      "每次改动都要在 Linux、Windows 和 macOS 上跑过 1,000 多项测试，Mac 包括 Intel 和 ARM 两种。",
    links: {
      architecture: "架构说明",
      ci: "测试运行记录",
    },
  },
  fit: {
    sentence: "我{count} Agent，主要用\u00a0{agent}，电脑是\u00a0{system}。",
    questions: {
      agent: "主要用哪个 Agent",
      count: "同时开几个",
      system: "什么系统",
    },
    answers: {
      claude: "Claude Code",
      codex: "Codex",
      other: "别的工具",
      one: "一次只开一个",
      many: "同时开好几个",
      windows: "Windows",
      mac: "Mac",
      linux: "Linux",
    },
    notes: [
      {
        when: "one",
        text: "一次只开一个的话，它自带的通知就够用了，不用装 Crewlight。",
      },
      { when: "many claude", text: "正合适。Claude Code 的支持最完整。" },
      {
        when: "many codex",
        text: "合适。有一个例外：Codex 不会报告一批并行的工具什么时候全部结束，同一时刻启动的工具仍然可能盖掉提问。",
      },
      {
        when: "many other",
        text: "可以试试。另外 17 种 Agent 和编辑器是实验性支持，能看到多少状态各不相同。",
      },
      {
        when: "many windows",
        text: "Windows 11 是正式支持的系统。安装包没有代码签名，第一次运行会有提示。",
      },
      {
        when: "many mac",
        text: "macOS 目前是预览版，要从源码启动。",
      },
      {
        when: "many linux",
        text: "Linux 目前是预览版，要从源码启动。",
      },
      {
        when: "many",
        text: "批准之后，那一行要等命令执行完才会变，因为没有哪个 Agent 会报告「已批准」。桌面应用目前只有英文界面。",
      },
    ],
  },
  install: {
    title: "安装",
    copy: "复制",
    copied: "已复制",
    source: {
      lead: "从源码启动，用的就是本页介绍的版本。需要 Git 和 Node.js 22 或更新的版本。",
      build: "下载并构建。",
      buildCode:
        "git clone https://github.com/QianQIUlp/Crewlight.git\ncd Crewlight\ncorepack enable\npnpm install --frozen-lockfile\npnpm build",
      agent: "接上你的 Agent。",
      claude: {
        text: "把打印出来的 hook 设置合并到 Claude Code 的设置文件里，原有内容要保留。文件在哪，命令的输出里有写。",
        code: "node packages/cli/dist/index.js setup claude-code --print",
        guide: "Claude Code 接入指南",
      },
      codex: {
        text: "把打印出来的 hook 设置合并到 Codex 的配置里，再到 Codex 的 /hooks 里确认信任。",
        code: "node packages/cli/dist/index.js setup codex-hooks --print",
        guide: "Codex 接入指南",
      },
      other: {
        text: "任何命令都可以这样启动。另外 17 种工具的接法各不相同，见接入说明。",
        code: "node packages/cli/dist/index.js run -- <命令>",
        guide: "接入说明",
      },
      open: "打开桌面应用，在里面启动本地服务。",
      openCode: "pnpm desktop:dev",
    },
    undoTitle: "不想用了怎么删",
    undo: "删掉加进去的 hook 设置、克隆下来的文件夹，还有保存状态的目录：Linux 是 ~/.local/state/crewlight，macOS 是 ~/Library/Application Support/Crewlight/state，Windows 是 %LOCALAPPDATA%\\Crewlight\\state。",
    windows: {
      title: "不想装 Git 和 Node.js",
      lead: "Windows 有 0.5.0 候选版的安装包，2026 年 8 月发布。上面讲的并行跟踪和崩溃恢复，这个版本里还没有。",
      warning:
        "安装包没有代码签名，运行时 Windows 会提示发布者未知。运行之前，请先和下载页上的 .sha256 文件核对校验值。",
      code: "Get-FileHash .\\crewlight-v0.5.0-windows-x64-installer.exe",
      action: "打开 v0.5.0 下载页",
    },
  },
  footer: {
    author: "Crewlight 由 {author} 开发和维护，MIT 许可证。",
    links: {
      source: "源码",
      issues: "反馈问题",
      architecture: "架构说明",
      license: "许可证",
    },
  },
  notFound: {
    title: "这个地址没有页面。",
    description: "你访问的页面不存在。",
    home: "回到首页",
  },
};
