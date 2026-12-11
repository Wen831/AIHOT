// 英文版用的行业词：类别、标签、主题和公司的英文名。键是 taxonomy.ts、topics.json 里的中文写法或 key；
// 换行业时和它们一起改。网页英文页和英文的公开接口都读这里，没写到的词照原样显示；tests/industry-english.standalone.test.ts 检查都写到了。
import type { CATEGORIES } from "./taxonomy.ts";

type CategoryKey = (typeof CATEGORIES)[number]["key"];

/** 类别：筛选标签、分类 RSS 标题、日报栏目。 */
export const CATEGORY_EN: Record<CategoryKey, { label: string; feedLabel: string; section: string }> = {
  "china-politics": { label: "Politics", feedLabel: "China Politics", section: "Domestic politics" },
  "china-society": { label: "Society", feedLabel: "Society", section: "Society & livelihood" },
  finance: { label: "Business", feedLabel: "Business & Finance", section: "Business & finance" },
  tech: { label: "Tech", feedLabel: "Tech", section: "Tech & gadgets" },
  international: { label: "World", feedLabel: "World", section: "World news" },
  match: { label: "Matches", feedLabel: "Matches", section: "Matches & results" },
  club: { label: "Clubs", feedLabel: "Clubs", section: "Clubs & national teams" },
  national: { label: "National teams", feedLabel: "National teams", section: "Clubs & national teams" },
  transfer: { label: "Transfers", feedLabel: "Transfers", section: "Transfer window" },
  github: { label: "GitHub", feedLabel: "GitHub trending", section: "GitHub trending projects" },
};

/** 标签（含 TAG_DISPLAY 里给读者看的短词）。 */
export const TAG_EN: Record<string, string> = {
  转会官宣: "Transfer done", 转会传闻: "Transfer rumor", 比赛赛果: "Results", 赛前动态: "Match preview",
  伤病停赛: "Injuries & bans", 教练变动: "Dugout changes", 国家队: "National team", "规则/判罚": "Rules & refereeing",
  判罚: "Refereeing", "财政/收购": "Finances", 财政: "Finances", 足球产业: "Football business", "深度/观点": "Analysis",
  观点: "Opinion", 时政要闻: "Politics", 社会热点: "Society", 财经商业: "Business", 科技数码: "Tech", 其他: "Other",
  英超: "Premier League", 西甲: "La Liga", 意甲: "Serie A", 德甲: "Bundesliga", 法甲: "Ligue 1", 中超: "Chinese Super League",
  欧冠: "Champions League", 欧联: "Europa League", 世界杯: "World Cup", 欧洲杯: "European Championship",
  亚洲杯: "Asian Cup", 亚冠: "AFC Champions League", 世俱杯: "Club World Cup", 欧国联: "Nations League",
  足总杯: "FA Cup", 国王杯: "Copa del Rey", 金球奖: "Ballon d'Or", 女足: "Women's football", 青训: "Youth academy",
  赛后言论: "Post-match quotes", 中美关系: "China–US relations", 台海: "Taiwan Strait", 房地产: "Real estate",
  芯片: "Chips", 新能源: "New energy", 航天: "Space",
};

/** 主题（topics.json 的 slug）：名字和一句话介绍。 */
export const TOPIC_EN: Record<string, { name: string; definition: string }> = {
  "real-madrid": { name: "Real Madrid", definition: "Everything Real Madrid: transfers, results, the dugout and the club's business." },
  barcelona: { name: "FC Barcelona", definition: "Everything Barcelona: transfers, results, La Masia and the club's business." },
  "man-city": { name: "Manchester City", definition: "Everything City: transfers, the Premier League and Champions League campaigns, club business." },
  arsenal: { name: "Arsenal", definition: "Everything Arsenal: transfers, the title race and club business." },
  liverpool: { name: "Liverpool", definition: "Everything Liverpool: transfers, the Premier League and Champions League campaigns, club business." },
  "man-utd": { name: "Manchester United", definition: "Everything United: transfers, results, the dugout and the rebuild." },
  bayern: { name: "Bayern München", definition: "Everything Bayern: the Bundesliga campaign, transfers and club business." },
  inter: { name: "Inter Milan", definition: "Everything Inter: the Serie A title race, the Champions League and transfers." },
  milan: { name: "AC Milan", definition: "Everything Milan: the Serie A campaign, transfers and boardroom moves." },
  juventus: { name: "Juventus", definition: "Everything Juventus: the Serie A campaign, transfers and club business." },
  psg: { name: "Paris Saint-Germain", definition: "Everything PSG: dominance in Ligue 1, the Champions League and transfers." },
  "atletico-madrid": { name: "Atlético Madrid", definition: "Everything Atlético: transfers, results, the dugout and the club's business." },
  chelsea: { name: "Chelsea", definition: "Everything Chelsea: transfers, results, the loan army and club business." },
  tottenham: { name: "Tottenham Hotspur", definition: "Everything Spurs: transfers, the Premier League campaign and the dugout." },
  newcastle: { name: "Newcastle United", definition: "Everything Newcastle: transfers, the Premier League campaign and the Saudi-era club business." },
  dortmund: { name: "Borussia Dortmund", definition: "Everything Dortmund: the Bundesliga campaign, academy sales and the Champions League." },
  leverkusen: { name: "Bayer Leverkusen", definition: "Everything Leverkusen: the Bundesliga campaign, transfers and club business." },
  napoli: { name: "Napoli", definition: "Everything Napoli: the Serie A campaign, transfers and club business." },
  fifa: { name: "FIFA", definition: "Everything FIFA: World Cup formats, statutes reform and governance decisions." },
  uefa: { name: "UEFA", definition: "Everything UEFA: Champions League formats, financial rules and disciplinary decisions." },
  "china-national": { name: "China men's national team", definition: "Everything about the Chinese men's national team: qualifiers, tournaments, squads, the dugout and policy." },
  "premier-league": { name: "Premier League", definition: "The Premier League: title and relegation races, key matches, refereeing and policy." },
  "la-liga": { name: "La Liga", definition: "La Liga: title and relegation races, Clásicos and key matches." },
  "serie-a": { name: "Serie A", definition: "Serie A: title and relegation races, the Milan and Rome derbies and key matches." },
  bundesliga: { name: "Bundesliga", definition: "The Bundesliga: the title race, Der Klassiker and key matches." },
  "ligue-1": { name: "Ligue 1", definition: "Ligue 1: the title race and key matches." },
  "chinese-super-league": { name: "Chinese Super League", definition: "The CSL: title and relegation races, key matches and club news." },
  "champions-league": { name: "Champions League", definition: "Every stage of the Champions League: league phase, knockouts, finals." },
  "europa-league": { name: "Europa League", definition: "Europa League results and storylines." },
  "world-cup": { name: "World Cup", definition: "Every stage of the World Cup: qualifiers, the draw, group stage and knockouts." },
  euro: { name: "European Championship", definition: "Every stage of the Euros: qualifiers, the tournament and knockouts." },
  "transfer-window": { name: "Transfer window", definition: "Done deals, agreed moves and reliable rumors: who went where, for how much, on what contract." },
  "match-reports": { name: "Results", definition: "Scores and key reports of finished matches: upsets, thrashings, record performances." },
  "injury-discipline": { name: "Injuries & bans", definition: "Key players' injuries, suspensions and disciplinary cases: who plays, who misses out, for how long." },
  "deep-analysis": { name: "Analysis & opinion", definition: "Football commentary, tactical analysis, match reviews and in-depth interviews worth reading." },
  "ballon-dor": { name: "Ballon d'Or", definition: "The Ballon d'Or and other individual awards: shortlists, odds and the ceremonies." },
};

/** 主题分组（topics.json 的 groups）。 */
export const TOPIC_GROUP_EN: Record<string, { name: string; blurb: string }> = {
  company: { name: "Clubs & teams", blurb: "Follow the key clubs and teams: transfers, campaigns and club business" },
  field: { name: "Competitions", blurb: "Go deep by competition: leagues, cups and continental tournaments" },
  genre: { name: "Story types", blurb: "Browse by kind: results, transfer sagas, injuries, analysis…" },
};

/** 日报报头“N 个新模型”。RELEASE 为 null 的行业用不到。 */
export const RELEASE_UNIT_EN = { one: "new release", many: "new releases" };
