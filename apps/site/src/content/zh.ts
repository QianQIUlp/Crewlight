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
    imageAlt: "Crewlight 列出五个编程 Agent，等待批准的那个排在最前面",
  },
  skip: "跳到正文",
  home: "Crewlight 首页",
  switchLanguage: { label: "English", href: "/", lang: "en" },
  nav: {
    label: "本页目录",
    items: [
      { label: "界面", href: "#app" },
      { label: "可靠性", href: "#parallel" },
      { label: "隐私", href: "#privacy" },
      { label: "安装", href: "#install" },
    ],
  },
  lamp: {
    on: "1 个在等你",
    off: "没人在等你",
  },
  hero: {
    titleOn: ["五个 Agent，", "有一个在等你。"],
    titleOff: ["五个 Agent，", "都不用你管。"],
    lead: "Agent 停下来等你批准的时候，看上去跟还在干活一样，切到它的终端才会发现。Crewlight 把所有 Claude Code 和 Codex 会话收进一个列表，需要你的那个排在最前面。",
    install: "安装",
    source: "在 GitHub 看源码",
    facts:
      "免费、开源的桌面应用，支持 Windows、macOS 和 Linux。只在你自己的电脑上运行，不用注册账号。",
  },
  board: {
    title: "你的会话",
    note: "会话是示例，状态由 Crewlight 的真实代码在这个页面里算出来。",
    pause: "暂停",
    resume: "继续",
    states: {
      waiting: "等你批准",
      using: "正在用 {tool}",
      working: "运行中",
      stale: "很久没动静",
      ready: "已完成",
      failed: "失败",
    },
  },
  terminal: {
    title: "{id} 的终端",
    question: "{agent} 想执行",
    allow: "允许",
    deny: "拒绝",
    allowed: "已允许。命令执行完，{id} 接着干活了。",
    denied: "已拒绝，{id} 接着干活了。",
    note: "回答在终端里进行。Crewlight 只告诉你是哪一个，不会替你批准。",
    announceAsk: "{id} 在等你。",
  },
  app: {
    title: "一个没人回答的问题，白等了 25 分钟。",
    lead: "14:06，一个 Agent 问能不能执行数据库迁移，你正盯着另一个终端。14:31 切回来，才看见它的问题。",
    without: "没有 Crewlight",
    with: "有 Crewlight",
    working: "干活",
    wait: "等了你 25 分钟",
    waitShort: "等了你 1 分钟",
    timelineNote: "这是举例，不是实测数据。",
    desktopAlt:
      "Crewlight 桌面应用：一条醒目的琥珀色横幅写着有一个会话需要你，下面的列表把它排在第一个",
    desktop:
      "桌面应用列出全部会话，顺序就是你该看的顺序：等你的、失败的、很久没动静的、正在运行的、已完成的。",
    companionAlt:
      "Crewlight 悬浮窗，因为有会话在等你而变成琥珀色，下面列着四个会话",
    companion:
      "悬浮窗停在编辑器上面。大家都在干活时它是灰的，有谁需要你，它就亮成琥珀色。",
    supportTitle: "能接哪些工具",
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
    lead: "Claude Code 会并行调用工具。假如其中一个停下来问你能不能执行，另一个过了一会儿正常结束，只看最新事件的话，列表就会显示「运行中」。提问其实还留在终端里。Agent 卡在那里，不会再发出任何消息，列表就一直错下去。",
    table: {
      caption: "每个事件之后，两种做法各显示什么",
      event: "发生了什么",
      read: "Read",
      bash: "Bash",
      lastEvent: "只看最新事件",
      crewlight: "Crewlight",
      wrong: "错了",
      events: [
        "Read 开始",
        "Bash 开始",
        "Bash 请求批准",
        "Read 结束",
        "你批准，Bash 执行完",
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
    title: "随机跑 2,000\u00a0段会话，Crewlight 一次提问都没丢",
    lead: "每盏灯是一段 Claude Code 会话，后台最多带三个子 Agent。从提问到回答，它一直显示着，灯就亮；中途丢过一次，灯就灭。现在就是你的浏览器在算，用的是 Crewlight 自己的代码和它测试里的随机生成器。",
    lastEvent: "只看最新事件",
    lastEventNote: "Crewlight v0.5.0 就是这么做的。",
    crewlight: "现在的 Crewlight",
    crewlightNote: "事件完全相同，改用记账的办法。",
    count: "{total} 段会话里，{missed} 段丢过提问",
    again: "换 2,000 段新的再跑一遍",
    running: "正在跑…",
    caveat:
      "会话是程序随机生成的，只能比较两种做法，说明不了你平时会遇到多少次。",
  },
  crash: {
    title: "强行杀掉 Crewlight，再启动，它还记得谁在等你。",
    lead: "Agent 在等你的时候不会再发消息。Crewlight 重启后如果从零开始，就不会知道还有谁在等。所以每次变化都先存盘，再确认收到；停机期间发生的事也会先记下来，等它回来补上。",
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
    outputTitle: "Crewlight 留下的",
    dropped: "已丢弃",
    filter: "只取这几个字段的代码",
    facts: [
      "Crewlight 只监听本机，网页想偷偷访问会被拒绝。没有任何云端服务。",
      "没结束的会话会保存到本地文件，包括状态、目录、主机名、工具名和内部 ID。会话一结束就从文件里删掉，不留历史记录。",
      "它会读取 Claude Code 和 Codex 的设置来检查有没有接好，但从不改动。它也没有能力替你批准任何操作。",
      "用提示词当标题的功能默认关闭。打开之后只显示前 60 个字符，不会存盘。",
    ],
  },
  decisions: {
    title: "几个更简单的办法，和没用它们的原因",
    option: "想过的办法",
    reason: "为什么没用",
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
  install: {
    title: "安装",
    copy: "复制",
    copied: "已复制",
    source: {
      title: "从源码安装，Windows、macOS、Linux 都可以",
      lead: "本页介绍的就是这个版本。需要 Git 和 Node.js 22 或更新的版本。",
      steps: [
        {
          text: "下载并构建。",
          code: "git clone https://github.com/QianQIUlp/Crewlight.git\ncd Crewlight\ncorepack enable\npnpm install --frozen-lockfile\npnpm build",
        },
        {
          text: "运行下面的命令，把它打印的 hook 设置合并到 Claude Code 的设置文件里，原有内容要保留。文件在哪，命令的输出里有写。",
          code: "node packages/cli/dist/index.js setup claude-code --print",
        },
        {
          text: "打开桌面应用，在里面启动本地服务。",
          code: "pnpm desktop:dev",
        },
      ],
      claude: "Claude Code 接入指南",
      codex: "Codex 接入指南",
      undo: "不想用了，删掉加进去的 hook 设置、克隆下来的文件夹，还有保存状态的目录：Linux 是 ~/.local/state/crewlight，macOS 是 ~/Library/Application Support/Crewlight/state，Windows 是 %LOCALAPPDATA%\\Crewlight\\state。",
    },
    windows: {
      title: "Windows 安装包",
      lead: "0.5.0 候选版，2026 年 8 月发布，不需要 Node.js。上面讲的并行跟踪和崩溃恢复，这个版本里还没有。",
      warning:
        "安装包没有代码签名，运行时 Windows 会提示发布者未知。运行之前，请先和下载页上的 .sha256 文件核对校验值。",
      code: "Get-FileHash .\\crewlight-v0.5.0-windows-x64-installer.exe",
      action: "打开 v0.5.0 下载页",
    },
  },
  fit: {
    title: "适不适合你",
    goodTitle: "适合",
    good: [
      "你会在一台电脑上同时开好几个 Claude Code 或 Codex。",
      "你想继续用现在的终端和编辑器，不想为此换一套。",
      "比起官网怎么说，你更愿意自己去看源码。",
    ],
    waitTitle: "暂时不适合",
    wait: [
      "一次只开一个 Agent，它自带的通知就够用了。",
      "主要用 Codex，而且经常并行调用工具。Codex 不会报告一批工具什么时候全部结束，同一时刻启动的工具仍然可能盖掉提问。",
      "希望批准之后列表马上更新。目前没有哪个 Agent 会报告「已批准」，所以那一行要等命令执行完才会变。",
      "需要带签名的安装包，或者中文界面。桌面应用目前只有英文。",
    ],
  },
  footer: {
    author: "Crewlight 由 {author} 开发和维护，MIT 许可证。",
    links: {
      source: "源码",
      issues: "反馈问题",
      architecture: "架构说明",
      license: "许可证",
    },
    typeface: "西文字体是 {typeface}，空中客车为驾驶舱屏幕定制的字体。",
  },
  notFound: {
    title: "这个地址没有页面。",
    description: "你访问的页面不存在。",
    home: "回到首页",
  },
};
