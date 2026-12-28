// Keep download links on the published release while a new version is being built.
export const publishedVersion = '0.1.0-beta.4';

export const content = {
  en: {
    title: 'RuntimeHell — JavaScript and TypeScript workbench',
    description: 'Run JavaScript and TypeScript in Node.js, Deno, Bun or Chromium. Inspect values beside your code, explore engine output and compare performance.',
    nav: ['The workbench', 'Inside the app', 'Download'], lang: 'Language', skip: 'Skip to content',
    hero: ['Run, inspect,', 'and compare.'],
    intro: 'A desktop workbench for JavaScript and TypeScript. See values beside the code, compare runtimes and explore the output of V8, SpiderMonkey and JavaScriptCore.',
    cta: 'Get the beta', source: 'Explore the source', platforms: 'Windows · macOS · Linux',
    caption: 'Real code. Real results. No console.log required.', screenAlt: 'RuntimeHell running TypeScript with an expanded object and its prototype beside the source',
    runtimeLabel: 'Execution runtimes',
    featureIntro: 'Values', featureTitle: 'See values beside the code', featureText: 'Expand objects and arrays next to their source lines. Inspect hidden properties and prototype chains directly in the editor.',
    featureBullets: ['Top-level values, no logging ceremony', 'Destructuring and multiple values per line', 'Accessor markers instead of surprise getter calls'],
    perfIntro: 'Performance Lab', perfTitle: 'Compare code and runtimes', perfText: 'Turn selections into benchmark cases. Choose runtimes and available optimizer profiles, then compare median time, throughput and the distribution of measurements.',
    perfCaption: 'An actual local benchmark. Results depend on your code, runtime and machine.', perfAlt: 'Performance Lab comparing two real JavaScript benchmark samples with results and a bar chart',
    layoutIntro: 'Layout', layoutTitle: 'Arrange your workspace', layoutText: 'Switch between layouts for editing, running and analysis. Move the tool panels, change the interface density or use focus mode.', layoutAlt: 'RuntimeHell layout controls with Code, Run and Analyze presets',
    moreTitle: 'More tools in the workbench',
    tools: [
      ['{ }', 'Engine internals', 'Explore AST, bytecode, IR and optimization traces when your engine build supports them.'],
      ['↳', 'Workspace packages', 'Install dependencies per workspace, insert an import with an optional README example, and get type definitions in the editor.'],
      ['⌘', 'Keyboard first', 'Monaco editing, a command palette and an optional LazyVim-style keymap profile.'],
      ['◐', 'Saved sessions', 'Restore your tabs and layout, and open the Console history to see completed runs in the current workspace.']
    ],
    releaseTitle: 'What’s new in',
    releaseHighlights: [
      ['Follow the run in order', 'Console messages follow execution order and show which runtime produced them. Click a line number to jump to the source.'],
      ['Reopen a closed file', 'Press F1 to search saved files. Restore the last closed tab with Ctrl+Shift+T on Windows and Linux or Cmd+Shift+T on macOS.'],
      ['Know what you measured', 'Performance Lab tracks the code you selected, keeps results when you rename a sample and tells you when there’s no clear winner.']
    ],
    downloadTitle: 'Download RuntimeHell', downloadText: 'Choose a build for your operating system and processor.',
    downloadNames: ['Windows', 'macOS · Apple Silicon', 'macOS · Intel', 'Linux'],
    installer: 'EXE installer', deb: 'DEB package', releaseNotes: 'Full release notes', checksums: 'SHA-256 checksums',
    cautionTitle: 'Before installing', caution: 'The builds are unsigned and macOS builds are unnotarized. Your OS may show a security warning. RuntimeHell executes code with your account’s permissions. Run only code you trust.',
    faqTitle: 'Getting started',
    faq: [
      ['How do I run my first snippet?', 'Open RuntimeHell, select Chromium in the runtime picker and run the sample with Ctrl+Enter on Windows or Linux, or Cmd+Enter on macOS. Expand a value beside the source or open Console to see output and run history.'],
      ['Does Values inspect every local variable?', 'Values captures top-level expressions and declarations when code runs. Results are snapshots, not a full debugger trace. Very large trees are bounded, and getters are not evaluated automatically.'],
      ['Are all runtimes and engines bundled?', 'Embedded Chromium is included. Other runtimes can use detected local installations or supported managed downloads. Analysis needs a compatible engine build; not every catalog entry supports every feature.'],
      ['What does beta mean here?', 'The main workflows are ready for testing, but bugs and platform-specific limitations remain possible. Keep backups of important workspaces and report reproducible issues on GitHub.']
    ],
    issues: 'Report an issue', close: 'Close screenshot', enlarge: 'View full screenshot', github: 'GitHub repository'
  },
  ru: {
    title: 'RuntimeHell — среда для JavaScript и TypeScript',
    description: 'Запускайте JavaScript и TypeScript в Node.js, Deno, Bun и Chromium. Смотрите значения рядом с кодом, исследуйте вывод движков и сравнивайте производительность.',
    nav: ['Рабочая среда', 'Возможности', 'Скачать'], lang: 'Язык', skip: 'К содержимому',
    hero: ['Запускай код.', 'Сравнивай.'],
    intro: 'Настольная среда для JavaScript и TypeScript. Смотри значения рядом с кодом, сравнивай среды выполнения и исследуй вывод V8, SpiderMonkey и JavaScriptCore.',
    cta: 'Скачать бету', source: 'Посмотреть исходники', platforms: 'Windows · macOS · Linux',
    caption: 'Настоящий код. Настоящие результаты. Без console.log.', screenAlt: 'TypeScript в RuntimeHell: раскрытый объект и его прототип рядом с исходным кодом',
    runtimeLabel: 'Среды выполнения',
    featureIntro: 'Values', featureTitle: 'Значения рядом с кодом', featureText: 'Раскрывай объекты и массивы рядом с их строками. Скрытые свойства и цепочки прототипов видны прямо в редакторе.',
    featureBullets: ['Значения верхнего уровня без лишнего логирования', 'Деструктуризация и несколько значений на строке', 'Геттеры помечаются, а не вызываются неожиданно'],
    perfIntro: 'Performance Lab', perfTitle: 'Сравнивай код и среды', perfText: 'Создавай тесты производительности из выделенных фрагментов. Выбирай среды и доступные профили оптимизации, затем сравнивай медиану, пропускную способность и распределение замеров.',
    perfCaption: 'Реальный локальный замер. Результаты зависят от кода, среды и компьютера.', perfAlt: 'Performance Lab: сравнение двух фрагментов JavaScript с реальными результатами и диаграммой',
    layoutIntro: 'Компоновка', layoutTitle: 'Настрой рабочее пространство', layoutText: 'Переключайся между компоновками для редактирования, запуска и анализа. Перемещай панели, меняй плотность интерфейса или включай режим фокуса.', layoutAlt: 'Настройка интерфейса RuntimeHell с пресетами Code, Run и Analyze',
    moreTitle: 'Другие инструменты',
    tools: [
      ['{ }', 'Внутри движка', 'Исследуй AST, байткод, IR и трассировки оптимизации — в пределах возможностей выбранной сборки движка.'],
      ['↳', 'Пакеты проекта', 'Устанавливай зависимости в выбранное рабочее пространство, вставляй импорты с примерами из README и получай определения типов в редакторе.'],
      ['⌘', 'С клавиатуры быстрее', 'Редактор Monaco, палитра команд и опциональный профиль сочетаний в стиле LazyVim.'],
      ['◐', 'Сохранение сессий', 'Восстанавливай вкладки и компоновку. Завершённые запуски для текущего рабочего пространства доступны в истории консоли.']
    ],
    releaseTitle: 'Что нового в',
    releaseHighlights: [
      ['Сообщения в порядке выполнения', 'Консоль показывает, в какой среде выполнялся код. Нажми номер строки рядом с сообщением, чтобы перейти к ней в редакторе.'],
      ['Возврат закрытой вкладки', 'Нажми F1 для поиска сохранённых файлов. Чтобы вернуть последнюю закрытую вкладку, нажми Ctrl+Shift+T в Windows и Linux или Cmd+Shift+T в macOS.'],
      ['Понятные результаты замеров', 'Performance Lab следит за выделенным кодом, сохраняет результаты при переименовании примера и показывает, когда у сравнения нет явного победителя.']
    ],
    downloadTitle: 'Скачать RuntimeHell', downloadText: 'Выбери сборку для своей операционной системы и процессора.',
    downloadNames: ['Windows', 'macOS · Apple Silicon', 'macOS · Intel', 'Linux'],
    installer: 'Установщик EXE', deb: 'Пакет DEB', releaseNotes: 'Полный список изменений', checksums: 'Контрольные суммы SHA-256',
    cautionTitle: 'Перед установкой', caution: 'Сборки распространяются без цифровой подписи, а сборки macOS также без нотариального заверения Apple. ОС может показать предупреждение. RuntimeHell запускает код с правами твоей учётной записи. Запускай только доверенный код.',
    faqTitle: 'С чего начать',
    faq: [
      ['Как запустить первый пример?', 'Открой RuntimeHell, выбери Chromium в списке сред и запусти пример через Ctrl+Enter в Windows или Linux либо Cmd+Enter в macOS. Раскрой значение рядом с кодом или открой Console, чтобы посмотреть вывод и историю запусков.'],
      ['Values показывает все локальные переменные?', 'Values фиксирует выражения и объявления верхнего уровня при выполнении кода. Это снимки значений, а не полная трассировка отладчика. Размер больших деревьев ограничен, геттеры автоматически не вызываются.'],
      ['Все среды и движки уже внутри?', 'Встроенный Chromium включён. Другие среды используют локальные установки или поддерживаемые загрузки. Для анализа нужна совместимая сборка движка; не каждый пункт каталога поддерживает все функции.'],
      ['Что здесь означает бета?', 'Основные сценарии готовы к тестированию, но возможны ошибки и ограничения отдельных платформ. Сохраняй резервные копии важных файлов и отправляй воспроизводимые баги на GitHub.']
    ],
    issues: 'Сообщить об ошибке', close: 'Закрыть скриншот', enlarge: 'Открыть скриншот целиком', github: 'Репозиторий GitHub'
  }
};
