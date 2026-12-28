import { canonicalCatalogFields, catalogSubjectText } from "../data/catalogUpdates";

/**
 * Natural-language search shared by publication and catalog filters.
 *
 * The matcher is local and deterministic: it understands Russian word forms,
 * construction synonyms and a one-character typo, while preserving AND
 * semantics for meaningful words in a multi-word query.
 */
const SEARCH_CACHE_LIMIT = 2_048;
const normalizedSearchCache = new Map<string, string>();

function cacheSearchValue<T>(cache: Map<string, T>, key: string, value: T) {
  if (cache.size >= SEARCH_CACHE_LIMIT) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, value);
  return value;
}

export function normalizeSearchKeywords(value: unknown) {
  const source = String(value || "");
  const cached = normalizedSearchCache.get(source);
  if (cached !== undefined) return cached;

  const normalized = source
    .normalize("NFKC")
    .toLocaleLowerCase("ru-RU")
    .replace(/(^|[^\p{L}\p{N}])3[\s-]*[дd](?=$|[^\p{L}\p{N}])/gu, "$13d")
    .replace(/\bosb\b/g, "осб")
    .replaceAll("ё", "е")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/кварц\s+винил/gu, "кварцвинил")
    .replace(/(^| )спс(?= |$)/gu, "$1spc")
    .trim();

  return cacheSearchValue(normalizedSearchCache, source, normalized);
}

const stopWords = new Set([
  "а", "без", "будет", "бы", "вам", "вас", "весь", "вместе", "внутри", "во", "возле", "все", "всю", "вся",
  "где", "да", "давайте", "для", "до", "его", "ее", "еще", "за", "здесь", "и", "из", "или", "им", "их",
  "как", "какая", "какие", "какой", "когда", "кто", "ли", "мне", "может", "можно", "мой", "мы", "на", "над",
  "нам", "наш", "не", "него", "нее", "необходимо", "ни", "но", "нужен", "нужна", "нужно", "нужны", "нужное",
  "нужные", "об", "около", "он", "она", "они", "от", "по", "под", "пожалуйста", "при", "про", "рядом", "с",
  "работа", "работы", "работу", "работ", "сам", "сама", "себе", "со", "там", "тебе", "только", "требуется", "требуются", "у", "хочу", "хотим", "чтобы",
  "это", "этот", "эту", "я", "ищу", "ищем", "найти", "найдите", "купить", "куплю", "заказать", "закажу",
  "сделать", "сделайте", "выполнить", "нуждается", "нуждаюсь", "надо", "можете", "помогите",
]);

type SearchConcept = {
  key: string;
  roots: string[];
  optionalWithSubject?: boolean;
  /** A concrete subject must occur in the publication/catalog item itself. */
  primaryRequired?: boolean;
};

// Vocabulary aliases bridge different but equivalent wording. Morphological
// endings are handled separately by searchTokenRoot below.
const concepts: SearchConcept[] = [
  { key: "asphalt", roots: ["асфальт"], primaryRequired: true },
  { key: "paving", roots: ["брусчат", "тротуарн"], primaryRequired: true },
  { key: "window", roots: ["окн", "окон", "стеклопакет", "остеклен"], primaryRequired: true },
  { key: "door", roots: ["двер"], primaryRequired: true },
  { key: "plot", roots: ["участ", "двор", "территор", "благоустр", "ландшафт", "озелен", "газон"] },
  { key: "sand", roots: ["песок", "песк"], primaryRequired: true },
  { key: "crushed-stone", roots: ["щебен", "щебн"], primaryRequired: true },
  { key: "gravel", roots: ["грави"], primaryRequired: true },
  { key: "concrete", roots: ["бетон", "железобетон"], primaryRequired: true },
  { key: "cement", roots: ["цемент"], primaryRequired: true },
  { key: "mortar", roots: ["раствор"], primaryRequired: true },
  { key: "screed", roots: ["стяжк"], primaryRequired: true },
  { key: "brick", roots: ["кирпич"], primaryRequired: true },
  { key: "masonry", roots: ["кладк", "кладоч"], primaryRequired: true },
  { key: "aerated-block", roots: ["газобетон", "газоблок"], primaryRequired: true },
  { key: "foam-block", roots: ["пеноблок"], primaryRequired: true },
  { key: "glass-block", roots: ["стеклоблок"], primaryRequired: true },
  { key: "building-block", roots: ["строительнблок"], primaryRequired: true },
  { key: "tile", roots: ["плиточ", "плитк", "кафел"], primaryRequired: true },
  { key: "slab", roots: ["плит"], primaryRequired: true },
  { key: "ceramic", roots: ["керамич"], primaryRequired: true },
  { key: "porcelain-tile", roots: ["керамогран"], primaryRequired: true },
  { key: "mosaic", roots: ["мозаик"], primaryRequired: true },
  { key: "drywall", roots: ["гипсокартон", "гкл"], primaryRequired: true },
  { key: "insulation", roots: ["утепл", "изоляц", "теплоизоляц"] },
  { key: "mineral-wool", roots: ["минват"], primaryRequired: true },
  { key: "foam-insulation", roots: ["пенопласт", "пенополистирол"], primaryRequired: true },
  { key: "foundation", roots: ["фундамент"] },
  { key: "pile", roots: ["свайн"], primaryRequired: true },
  { key: "fence", roots: ["забор", "огражден"], primaryRequired: true },
  { key: "gate", roots: ["ворот"], primaryRequired: true },
  { key: "roof", roots: ["крыш", "кровл"] },
  { key: "roof-tile", roots: ["черепиц"], primaryRequired: true },
  { key: "profiled-sheet", roots: ["профнастил"], primaryRequired: true },
  { key: "slate", roots: ["шифер"], primaryRequired: true },
  { key: "roofing-felt", roots: ["рубероид"], primaryRequired: true },
  { key: "gutter", roots: ["водосток"], primaryRequired: true },
  { key: "snow-retainer", roots: ["снегозадерж", "снегодерж"], primaryRequired: true },
  { key: "facade", roots: ["фасад", "облицов"] },
  { key: "siding", roots: ["сайдинг"], primaryRequired: true },
  { key: "floor", roots: ["напольн", "покрыт", "наливнпол"] },
  { key: "vinyl-floor", roots: ["кварцвинил", "винилов"], primaryRequired: true },
  { key: "laminate", roots: ["ламинат"], primaryRequired: true },
  { key: "linoleum", roots: ["линолеум"], primaryRequired: true },
  { key: "parquet", roots: ["паркет"], primaryRequired: true },
  { key: "ceiling", roots: ["потол"] },
  { key: "plaster", roots: ["штукатур", "выравнивстен"], primaryRequired: true },
  { key: "putty", roots: ["шпаклев", "шпатлев"], primaryRequired: true },
  { key: "wallpaper", roots: ["обои", "обойн", "поклей", "оклей"], primaryRequired: true },
  { key: "plumbing", roots: ["сантех", "водоснаб", "канализац"] },
  { key: "pipe", roots: ["труб"], primaryRequired: true },
  { key: "mixer", roots: ["смесител"], primaryRequired: true },
  { key: "toilet", roots: ["унитаз"], primaryRequired: true },
  { key: "sink", roots: ["раковин"], primaryRequired: true },
  { key: "chandelier", roots: ["люстр"], primaryRequired: true },
  { key: "lighting", roots: ["освещен", "светильник"], primaryRequired: true },
  { key: "wall-panel", roots: ["панел"], primaryRequired: true },
  { key: "routing", roots: ["разводк", "развест"] },
  { key: "electric-panel", roots: ["электрощит"], primaryRequired: true },
  { key: "street", roots: ["уличн", "улиц", "наружн"] },
  { key: "wiring", roots: ["электропровод", "проводк"], primaryRequired: true },
  { key: "electric", roots: ["электр"] },
  { key: "cable", roots: ["кабел"], primaryRequired: true },
  { key: "socket", roots: ["розет"], primaryRequired: true },
  { key: "switch", roots: ["выключател"], primaryRequired: true },
  { key: "heating", roots: ["отоплен"] },
  { key: "radiator", roots: ["радиатор"], primaryRequired: true },
  { key: "boiler", roots: ["котел"], primaryRequired: true },
  { key: "ventilation", roots: ["вентиляц"] },
  { key: "conditioner", roots: ["кондицион"], primaryRequired: true },
  { key: "bath", roots: ["ванн"], primaryRequired: true },
  { key: "shower", roots: ["душев", "кабин"], primaryRequired: true },
  { key: "soundproof", roots: ["шумоизоляц", "звукоизоляц", "акустич"], primaryRequired: true },
  { key: "furniture", roots: ["мебел", "кухн"] },
  { key: "cabinet", roots: ["шкаф"], primaryRequired: true },
  { key: "furniture-suite", roots: ["гарнитур"], primaryRequired: true },
  { key: "countertop", roots: ["столешниц"], primaryRequired: true },
  { key: "wood", roots: ["пиломатериал", "дерев", "столяр", "плотниц"] },
  { key: "board", roots: ["доск"], primaryRequired: true },
  { key: "timber", roots: ["брус"], primaryRequired: true },
  { key: "plywood", roots: ["фанер"], primaryRequired: true },
  { key: "tool", roots: ["инструмент", "оборудован"] },
  { key: "trencher", roots: ["траншеекоп", "грунторез", "баров"], primaryRequired: true },
  { key: "excavator", roots: ["экскаватор"], primaryRequired: true },
  { key: "bulldozer", roots: ["бульдозер"], primaryRequired: true },
  { key: "grader", roots: ["автогрейдер", "грейдер"], primaryRequired: true },
  { key: "loader", roots: ["погрузчик", "погрузоч"], primaryRequired: true },
  { key: "roller", roots: ["каток", "катк", "виброкат"], primaryRequired: true },
  { key: "crane", roots: ["автокран", "башеннкран"], primaryRequired: true },
  { key: "manipulator", roots: ["манипулятор"], primaryRequired: true },
  { key: "lift", roots: ["подъемник"], primaryRequired: true },
  { key: "warehouse", roots: ["склад"], primaryRequired: true },
  { key: "hangar", roots: ["ангар"], primaryRequired: true },
  { key: "geodesy", roots: ["геодез", "межеван", "топограф", "кадастр"], primaryRequired: true },
  { key: "welding", roots: ["сварк", "свароч", "сварщ", "сварит", "сварим", "сварю"], primaryRequired: true },
  { key: "metal-structures", roots: ["металлоконструкц"], primaryRequired: true },
  { key: "drilling", roots: ["бурен", "сверлен", "бурит", "бурим", "пробур", "сверлит", "просверл"], primaryRequired: true },
  { key: "excavation", roots: ["землян", "землерой", "землекоп", "котлован", "транше", "канав", "ямк"], primaryRequired: true },
  { key: "dig", roots: ["копа", "копк", "копан", "выкоп", "выкапы", "раскоп", "раскапы", "вскоп", "вскапы", "прокоп", "прокапы", "откоп", "откапы", "рыт", "выры", "разры", "проры"], optionalWithSubject: true, primaryRequired: true },
  { key: "lay", roots: ["уклад", "уклады", "улож", "полож", "класть", "постел", "настел"], optionalWithSubject: true },
  { key: "install", roots: ["установ", "монтаж", "монтир", "смонтир", "подключ", "обшит", "обшив", "повес", "провест"], optionalWithSubject: true },
  { key: "provider", roots: ["мастер", "специалист", "исполнител", "работник", "бригад", "подрядчик"], optionalWithSubject: true },
  { key: "repair", roots: ["ремонт", "отремонт", "почин", "чинит", "чиню", "устран"] },
  { key: "rent", roots: ["аренд", "прокат", "напрокат"] },
  { key: "delivery", roots: ["достав", "привез", "привоз", "перевоз"] },
  { key: "build", roots: ["строител", "строит", "постро", "возвед"] },
  { key: "paint", roots: ["покрас", "окрас", "красит", "маляр"] },
  { key: "paint-material", roots: ["краск"], primaryRequired: true },
  { key: "enamel", roots: ["эмал"], primaryRequired: true },
  { key: "primer", roots: ["грунтовк"], primaryRequired: true },
  { key: "demolish", roots: ["демонтаж", "демонт", "снест", "снос"] },
  { key: "waste", roots: ["мусор", "утилиз", "вывоз"] },
  { key: "design", roots: ["дизайн", "проект"] },
  { key: "turnkey", roots: ["ключ", "комплексн"] },
];

function concept(word: string) {
  if (/^пол(?:ы|а|у|ом|ах|ов)?$/u.test(word)) return concepts.find((entry) => entry.key === "floor");
  if (/^сва(?:я|и|ю|е|ей|й|ям|ями|ях)$/u.test(word)) return concepts.find((entry) => entry.key === "pile");
  if (/^ям(?:а|ы|у|е|ой|ам|ами|ах)?$/u.test(word)) return concepts.find((entry) => entry.key === "excavation");
  if (/^(?:рыл[аи]?|ро(?:ем|ешь|ет|ют|йте|й|я))$/u.test(word)) return concepts.find((entry) => entry.key === "dig");
  if (/^бар(?:а|у|ом|ы|ой)?$/u.test(word)) return concepts.find((entry) => entry.key === "trencher");
  return concepts.find((entry) => entry.roots.some((root) => word.startsWith(root)));
}

function auxiliaryAction(word: string) {
  const meaning = concept(word);
  if (meaning) return Boolean(meaning.optionalWithSubject);
  // These verbs describe an action, while the searchable object normally sits
  // in another word: “залить фундамент”, “заменить проводку”, etc.
  return /^(?:укат|зал|отсып|засып|выкоп|пролож|пробур|просверл|постел|настел|подключ|замен|помен|собра|разобра|убра|сня|постав|сдел|выполн|заказ|куп|найд|ищ).*/u.test(word);
}

type SearchIntent = "material" | "service" | "equipment" | "any";

const EQUIPMENT_CONCEPTS = new Set([
  "trencher", "excavator", "bulldozer", "grader", "loader", "roller", "crane", "manipulator", "lift",
]);
const EQUIPMENT_CONTEXT = /^(?:спецтехник|техник|машин(?:а|ы|у|ой|е|ам|ами|ах)?$|оборудован|механиз(?:м|ации)|агрегат)/u;
const RENTAL_WORD = /^(?:аренд|прокат|напрокат)/u;
const MAINTENANCE_WORD = /^(?:устран|ремонт|отремонт|почин|чинит|чиню|обслужив|диагностик)/u;
const SERVICE_VERB = /^(?:сделать|сделайте|шпаклеват|шпатлеват|штукатурит|поклеит|повес|развест|пролож|замен|помен|пробур|просверл|обшит|обшив|сварит|сварим|сварю)/u;

/** Section/transaction words route the search instead of becoming extra subjects. */
function routingWord(word: string, intent: SearchIntent) {
  return RENTAL_WORD.test(word) || (intent === "equipment" && EQUIPMENT_CONTEXT.test(word)) ||
    /^(?:услуг(?:а|и|у|ой|ами|ах)?|материал(?:ы|ов|ами)?|товар(?:ы|ов)?)$/u.test(word);
}

const MATERIAL_PRODUCT_ROOTS = [
  "керамич",
  "плит",
  "кафел",
  "керамогран",
  "мозаик",
  "песок",
  "песк",
  "щеб",
  "грави",
  "кирпич",
  "газобетон",
  "пеноблок",
  "гипсокартон",
  "гкл",
  "осб",
  "пен",
  "минват",
  "пенопласт",
  "утеплител",
  "краск",
  "эмал",
  "грунтовк",
  "ванн",
  "душев",
  "кабин",
  "шумоизоляц",
  "звукоизоляц",
  "акустич",
  "стеклоблок",
  "снегозадерж",
  "снегодерж",
  "труб",
  "кабел",
  "смесител",
  "унитаз",
  "раковин",
  "радиатор",
  "котел",
  "ламинат",
  "кварцвинил",
  "черепиц",
  "металлочерепиц",
  "профнастил",
  "рубероид",
  "линолеум",
  "паркет",
  "пиломатериал",
  "доск",
  "брус",
  "фанер",
  "цемент",
  "бетон",
  "раствор",
] as const;

const queryIntentCache = new Map<string, SearchIntent>();

function querySearchIntent(query: unknown): SearchIntent {
  const value = normalizeSearchKeywords(query);
  const cached = queryIntentCache.get(value);
  if (cached) return cached;
  const words = value.split(" ").filter(Boolean);
  const meanings = words.map(word => concept(word)?.key);
  const transactionIndex = words.findIndex(word => RENTAL_WORD.test(word) || /^(?:купить|куплю|покупка|продажа|продам)$/u.test(word));
  const serviceActionIndex = words.findIndex(word => MAINTENANCE_WORD.test(word) || concept(word)?.key === "install");
  const machineIndex = words.findIndex(word => EQUIPMENT_CONTEXT.test(word) || EQUIPMENT_CONCEPTS.has(concept(word)?.key || ""));
  const machinePurpose = machineIndex >= 0 && machineIndex < serviceActionIndex &&
    words.slice(machineIndex + 1, serviceActionIndex).includes("для");
  let intent: SearchIntent = "any";

  // Servicing a machine is a service; hiring the machine (even with an
  // operator) belongs to equipment. Incidental description text never routes a query.
  if (words.some(word => /^(?:материал(?:ы|ов|ами)?|товар(?:ы|ов)?)$/u.test(word))) {
    intent = "material";
  } else if (serviceActionIndex >= 0 && !machinePurpose && (transactionIndex < 0 || serviceActionIndex < transactionIndex)) {
    intent = "service";
  } else if (words.some(word => /^(?:запчаст|запасн)/u.test(word))) {
    intent = "material";
  } else if (
    words.some(word => RENTAL_WORD.test(word) || EQUIPMENT_CONTEXT.test(word)) ||
    meanings.some(key => Boolean(key && EQUIPMENT_CONCEPTS.has(key)))
  ) {
    const diggingByMachine = meanings.includes("dig") &&
      words.some(word => EQUIPMENT_CONCEPTS.has(concept(word)?.key || "") && /(?:ом|ами)$/u.test(word));
    intent = diggingByMachine && !words.some(word => RENTAL_WORD.test(word) || EQUIPMENT_CONTEXT.test(word))
      ? "service" : "equipment";
  } else if (/(?:^| )(?:купить|куплю|покупка|продажа|продам|материал(?:ы|ов|ами)?|товар(?:ы|ов)?|поставка)(?: |$)/u.test(value)) {
    intent = "material";
  } else if (
    /(?:^| )(?:работа|работы|работу|услуга|услуги|мастер|мастера|исполнитель|бригада|подрядчик|укладка|укладывать|уложить|положить|постелить|настелить|монтаж|монтировать|смонтировать|установка|установить|ремонт|отремонтировать|строительство|построить|возведение|покраска|окраска|покрасить|штукатурка|шпаклевка|кладка|сборка|собрать|залить|отсыпать|засыпать|укатать|бетонирование|асфальтирование|сварка|бурение|сверление)(?: |$)/u.test(value) ||
    meanings.includes("dig") || words.some(word => SERVICE_VERB.test(word)) ||
    words.some(word => /^(?:электрик|сантехник|штукатур|маляр)(?:а|у|ом|и|ов)?$/u.test(word)) ||
    words.some(word => /^(?:землян|землерой|землекоп)/u.test(word))
  ) {
    intent = "service";
  } else if (words.some(word => MATERIAL_PRODUCT_ROOTS.some(root => word.startsWith(root)))) {
    intent = "material";
  }
  return cacheSearchValue(queryIntentCache, value, intent);
}

/** Bare subjects follow the selected catalog; explicit rent/buy/work requests keep their intent. */
function scopedQueryIntent(query: unknown, catalogSection?: string): SearchIntent {
  const intent = querySearchIntent(query);
  if (!sectionMarker(catalogSection)) return intent;
  const words = normalizeSearchKeywords(query).split(" ");
  const explicit = queryActionRequirements(query).length > 0 || words.some(word =>
    RENTAL_WORD.test(word) || MAINTENANCE_WORD.test(word) || SERVICE_VERB.test(word) ||
    /^(?:купить|куплю|покупка|продажа|продам|поставка|материал(?:ы|ов)?|товар(?:ы|ов)?|услуг(?:а|и)|мастер|бригада|подрядчик)$/u.test(word));
  return explicit ? intent : "any";
}

function valueMatchesIntent(value: string, intent: SearchIntent) {
  if (intent === "any") return true;

  // Explicit section markers take precedence over words such as “услуги” or
  // “техника” inside a title/description. Catalog paths start with their section.
  if (value.includes("разделтехника")) return intent === "equipment";
  if (value.includes("разделматериалы")) return intent === "material";
  if (value.includes("разделуслуги") || value.includes("разделрешения")) return intent === "service";
  if (/^(?:техника|спецтехника)(?: |$)/u.test(value)) return intent === "equipment";
  if (/^материалы(?: |$)/u.test(value)) return intent === "material";
  if (/^(?:услуги|комплексные решения)(?: |$)/u.test(value)) return intent === "service";

  const words = value.split(" ");
  const looksLikeEquipment = words.some(word =>
    EQUIPMENT_CONCEPTS.has(concept(word)?.key || "") || EQUIPMENT_CONTEXT.test(word)
  );
  const looksLikeService =
    /(?:^| )(?:услуга|услуги|работа|работы|мастер|бригада|подрядчик|укладка|настил|монтаж|установка|устройство|ремонт|строительство|возведение|покраска|окраска|штукатурка|шпаклевка|кладка|сборка|отсыпка|засыпка|укатка|бетонирование|асфальтирование)(?: |$)/u.test(value) ||
    words.some(word => MAINTENANCE_WORD.test(word) || concept(word)?.key === "dig" || /^(?:землян|землерой|землекоп)/u.test(word));
  const looksLikeMaterial =
    /(?:^| )(?:материал(?:ы|ов|ами)?|товар(?:ы|ов)?|продажа|продам|поставка)(?: |$)/u.test(value) ||
    words.some(word => MATERIAL_PRODUCT_ROOTS.some(root => word.startsWith(root)));

  if (intent === "equipment") return looksLikeEquipment && !words.some(word => MAINTENANCE_WORD.test(word));
  if (intent === "material") return looksLikeMaterial && !looksLikeService && !looksLikeEquipment;
  return looksLikeService;
}

function removeFirstMatchingSuffix(value: string, suffixes: readonly string[]) {
  for (const suffix of suffixes) {
    if (value.endsWith(suffix)) return value.slice(0, -suffix.length);
  }
  return value;
}

const PERFECTIVE_1 = ["ившись", "ывшись", "ивши", "ывши", "ив", "ыв"] as const;
const PERFECTIVE_2 = ["вшись", "вши", "в"] as const;
const REFLEXIVE = ["ся", "сь"] as const;
const ADJECTIVE = ["ими", "ыми", "его", "ого", "ему", "ому", "ее", "ие", "ые", "ое", "ей", "ий", "ый", "ой", "ем", "им", "ым", "ом", "их", "ых", "ую", "юю", "ая", "яя", "ою", "ею"] as const;
const PARTICIPLE_1 = ["ем", "нн", "вш", "ющ", "щ"] as const;
const PARTICIPLE_2 = ["ивш", "ывш", "ующ"] as const;
const VERB_1 = ["ила", "ыла", "ена", "ейте", "уйте", "ите", "или", "ыли", "ей", "уй", "ил", "ыл", "им", "ым", "ен", "ило", "ыло", "ено", "ят", "ует", "уют", "ит", "ыт", "ены", "ить", "ыть", "ишь", "ую", "ю"] as const;
const VERB_2 = ["ла", "на", "ете", "йте", "ли", "й", "л", "ем", "н", "ло", "но", "ет", "ны", "ть", "ешь", "нно"] as const;
const NOUN = ["иями", "ями", "ами", "ией", "иям", "ием", "иях", "ев", "ов", "ие", "ье", "еи", "ии", "ей", "ой", "ий", "ям", "ем", "ам", "ом", "о", "у", "ах", "ях", "ы", "ь", "ию", "ью", "ю", "ия", "ья", "я", "а", "евы", "овы", "е", "и"] as const;

/** A compact implementation of the Russian Porter/Snowball stemmer. */
export function searchTokenRoot(wordValue: unknown) {
  const word = normalizeSearchKeywords(wordValue);
  if (!word || word.includes(" ") || !/^[а-я]+$/u.test(word) || word.length < 4) return word;

  const firstVowel = word.search(/[аеиоуыэюя]/u);
  if (firstVowel < 0 || firstVowel === word.length - 1) return word;
  const prefix = word.slice(0, firstVowel + 1);
  let rv = word.slice(firstVowel + 1);

  let next = removeFirstMatchingSuffix(rv, PERFECTIVE_1);
  if (next === rv) {
    for (const suffix of PERFECTIVE_2) {
      if (!rv.endsWith(suffix)) continue;
      const before = rv.slice(0, -suffix.length);
      if (/[ая]$/u.test(before)) next = before;
      break;
    }
  }

  if (next !== rv) {
    rv = next;
  } else {
    rv = removeFirstMatchingSuffix(rv, REFLEXIVE);
    const adjective = removeFirstMatchingSuffix(rv, ADJECTIVE);
    if (adjective !== rv) {
      rv = adjective;
      const participle = removeFirstMatchingSuffix(rv, PARTICIPLE_1);
      if (participle !== rv && /[ая]$/u.test(participle)) rv = participle;
      else rv = removeFirstMatchingSuffix(rv, PARTICIPLE_2);
    } else {
      const verb1 = removeFirstMatchingSuffix(rv, VERB_1);
      if (verb1 !== rv) rv = verb1;
      else {
        let verb2 = rv;
        for (const suffix of VERB_2) {
          if (!rv.endsWith(suffix)) continue;
          const before = rv.slice(0, -suffix.length);
          if (/[ая]$/u.test(before)) verb2 = before;
          break;
        }
        rv = verb2 !== rv ? verb2 : removeFirstMatchingSuffix(rv, NOUN);
      }
    }
  }

  rv = rv.replace(/и$/u, "");
  if (/ость?$/u.test(rv)) rv = rv.replace(/ость?$/u, "");
  if (/ейше$/u.test(rv)) rv = rv.replace(/ейше$/u, "");
  if (/нн$/u.test(rv)) rv = rv.slice(0, -1);
  else rv = rv.replace(/ь$/u, "");

  const result = prefix + rv;
  return result.length >= 3 ? result : word;
}

function oneEditApart(left: string, right: string) {
  if (left === right) return true;
  if (left.length < 5 || right.length < 5 || Math.abs(left.length - right.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (left.length > right.length) i++;
    else if (right.length > left.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (i < left.length || j < right.length ? 1 : 0) <= 1;
}

type SearchToken = {
  word: string;
  root: string;
  concept?: string;
  primaryRequired?: boolean;
  relatedConcepts?: readonly string[];
};

const searchTokensCache = new Map<string, SearchToken[]>();

function searchTokens(value: unknown): SearchToken[] {
  const normalized = normalizeSearchKeywords(value);
  const cached = searchTokensCache.get(normalized);
  if (cached) return cached;

  const tokens = normalized
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const meaning = concept(word);
      return {
        word,
        root: searchTokenRoot(word),
        concept: meaning?.key,
        primaryRequired: meaning?.primaryRequired,
      };
    });

  return cacheSearchValue(searchTokensCache, normalized, tokens);
}

const queryRequirementsCache = new Map<string, SearchToken[]>();
const queryActionRequirementsCache = new Map<string, SearchToken[]>();

function queryActionRequirements(query: unknown): SearchToken[] {
  const normalized = normalizeSearchKeywords(query);
  const cached = queryActionRequirementsCache.get(normalized);
  if (cached) return cached;

  const unique = new Map<string, SearchToken>();
  for (const word of normalized.split(" ").filter(Boolean)) {
    const meaning = concept(word);
    if (!meaning?.optionalWithSubject || meaning.key === "provider") continue;
    const token = {
      word,
      root: searchTokenRoot(word),
      concept: meaning.key,
      primaryRequired: false,
    };
    if (!unique.has(meaning.key)) unique.set(meaning.key, token);
  }
  return cacheSearchValue(
    queryActionRequirementsCache,
    normalized,
    [...unique.values()]
  );
}

function queryRequirements(query: unknown): SearchToken[] {
  const normalized = normalizeSearchKeywords(query);
  const cached = queryRequirementsCache.get(normalized);
  if (cached) return cached;

  const intent = querySearchIntent(query);
  const words = normalized
    .split(" ")
    .filter((word) => word && !stopWords.has(word) && !routingWord(word, intent));
  if (!words.length) {
    return cacheSearchValue(queryRequirementsCache, normalized, []);
  }

  const subjectWords = words.filter((word) => !auxiliaryAction(word));
  const required = subjectWords.length ? subjectWords : words;
  const unique = new Map<string, SearchToken>();
  const ceramicSlabMeansTile = required.some(
    (word) => concept(word)?.key === "ceramic"
  );

  const hasExcavationSubject = required.some(word => concept(word)?.key === "excavation");
  for (const word of required) {
    const detectedMeaning = concept(word);
    const meaning =
      ceramicSlabMeansTile && detectedMeaning?.key === "slab"
        ? concepts.find((entry) => entry.key === "tile")
        : detectedMeaning;
    const relatedConcepts = meaning?.key === "excavation"
      ? intent === "equipment" && /^(?:землян|землерой|землекоп)/u.test(word)
        ? ["trencher", "excavator", "bulldozer", "grader"] : ["trencher"]
      : meaning?.key === "dig" ? ["excavation"]
      : meaning?.key === "excavator" && hasExcavationSubject && intent === "equipment" ? ["trencher"]
      : undefined;
    const token: SearchToken = {
      word,
      root: searchTokenRoot(word),
      concept: meaning?.key,
      primaryRequired: meaning?.primaryRequired,
      relatedConcepts,
    };
    // Слова одного строительного смысла не должны искусственно сужать поиск:
    // «керамическая плита» — один предмет, а не два независимых требования.
    const key = token.concept ? `concept:${token.concept}` : `root:${token.root}`;
    if (!unique.has(key)) unique.set(key, token);
  }

  return cacheSearchValue(queryRequirementsCache, normalized, [...unique.values()]);
}

function tokenMatchScore(requirement: SearchToken, token: SearchToken) {
  if (token.word === requirement.word) return 140;
  if (requirement.concept && requirement.concept === token.concept) {
    return requirement.root === token.root ? 125 : 110;
  }
  if (token.concept && requirement.relatedConcepts?.includes(token.concept)) return 85;
  // Once a query word has an explicit domain meaning, do not let an unrelated
  // word with a shared prefix replace it ("грунтовка" is not "грунт").
  if (requirement.concept && requirement.concept !== token.concept) return 0;
  if (
    requirement.word.length >= 3 &&
    token.word.length >= 3 &&
    (token.word.startsWith(requirement.word) || requirement.word.startsWith(token.word))
  ) {
    return 90;
  }
  if (
    requirement.root.length >= 3 &&
    token.root.length >= 3 &&
    (token.root === requirement.root ||
      token.root.startsWith(requirement.root) ||
      requirement.root.startsWith(token.root))
  ) {
    return 75;
  }
  return oneEditApart(requirement.root, token.root) ? 35 : 0;
}

function requirementsScore(value: unknown, requirements: SearchToken[]) {
  if (!requirements.length) return 0;
  const tokens = searchTokens(value);
  if (!tokens.length) return -1;

  let score = 0;
  for (const requirement of requirements) {
    const best = tokens.reduce(
      (current, token) => Math.max(current, tokenMatchScore(requirement, token)),
      0
    );
    if (!best) return -1;
    score += best;
  }
  return score;
}

/**
 * Higher values mean a closer result. `-1` means that at least one meaningful
 * part of the query is absent. This keeps multi-word search precise while
 * allowing material/service synonyms to meet the same requirement.
 */
export function searchRelevanceScore(value: unknown, query: unknown, catalogSection?: string) {
  const normalizedQuery = normalizeSearchKeywords(query);
  const requirements = queryRequirements(query);
  const normalizedValue = normalizeSearchKeywords(value);
  if (!valueMatchesIntent(normalizedValue, scopedQueryIntent(query, catalogSection))) return -1;
  if (!requirements.length) return 0;
  let score = normalizedValue.includes(normalizedQuery) ? 900 : 0;
  const matchedRequirementsScore = requirementsScore(value, requirements);
  if (matchedRequirementsScore < 0) return -1;
  score += matchedRequirementsScore;

  return score;
}

export function matchesSearchKeywords(value: unknown, query: unknown, catalogSection?: string) {
  return searchRelevanceScore(catalogSubjectText(value), query, catalogSection) >= 0;
}

/**
 * Catalog paths contain broad parent groups. A concrete query (for example,
 * “каток” or “погрузчик”) must therefore occur in the leaf title, otherwise a
 * neighbouring item from the same group would become a false result.
 */
export function catalogSearchRelevanceScore(
  primaryTitle: unknown,
  searchablePath: unknown,
  query: unknown,
  catalogSection?: string
) {
  const scope = catalogSubjectText(primaryTitle);
  const primaryRequirements = queryRequirements(query).filter(
    (requirement) => requirement.primaryRequired
  );
  if (
    primaryRequirements.length &&
    requirementsScore(scope, primaryRequirements) < 0
  ) {
    return -1;
  }
  const relevance = searchRelevanceScore(`${searchablePath} ${scope}`, query, catalogSection);
  if (relevance < 0) return -1;

  const actionRequirements = queryActionRequirements(query);
  const actionScore = requirementsScore(scope, actionRequirements);
  return relevance +
    (actionRequirements.length && actionScore >= 0 ? 2_000 + actionScore : 0);
}

function sectionMarker(value: unknown) {
  const section = normalizeSearchKeywords(value);
  if (/^(?:materials?|материалы)$/u.test(section)) return "разделматериалы";
  if (/^(?:services?|услуги)$/u.test(section)) return "разделуслуги";
  if (/^(?:solutions?|complex|комплексные решения)$/u.test(section)) return "разделрешения";
  if (/^(?:equipment|machinery|техника|спецтехника)$/u.test(section)) return "разделтехника";
  return "";
}

function publicationSectionMarker(item: Record<string, any>) {
  for (const value of [item.catalogSection, item.section, item.catalogType, Array.isArray(item.catalogPath) ? item.catalogPath[0] : ""]) {
    const marker = sectionMarker(value);
    if (marker) return marker;
  }
  const category = normalizeSearchKeywords(item.category);
  const marker = sectionMarker(category);
  if (marker) return marker;
  // Legacy publications have a category but no catalogSection/catalogPath.
  if (/^(?:ремонт квартир|дизайн и проектирование|строительство)$/u.test(category)) return "разделрешения";
  if (/^(?:отделочные работы|электрика|сантехника|полы|крыша и фасад|участок и благоустройство|инженерные системы|окна и двери|мебель|дополнительные услуги|земляные работы)$/u.test(category)) return "разделуслуги";
  return "";
}

const publicationIdentityCache = new WeakMap<object, string>();
const publicationPrimaryCache = new WeakMap<object, string>();
const publicationStructuredCache = new WeakMap<object, string>();
const publicationFullTextCache = new WeakMap<object, string>();

/**
 * Searchable identity of a publication. Unlike the full text, this deliberately
 * excludes description, author and generated search tags: a passing mention of
 * another machine or service must not change what the publication actually is.
 */
export function publicationSearchIdentityText(item: Record<string, any>) {
  const cached = publicationIdentityCache.get(item);
  if (cached !== undefined) return cached;

  const catalog = canonicalCatalogFields(item);
  const text = [
    item.title,
    item.name,
    catalog.category,
    catalog.subcategory,
    catalog.catalogCategoryTitle,
    item.catalogGroupTitle,
    catalogSubjectText(catalog.subcategory),
    item.offerActionLabel,
    publicationSectionMarker(catalog),
    ...(Array.isArray(catalog.catalogPath) ? catalog.catalogPath : []),
  ]
    .filter((entry) => typeof entry === "string")
    .join(" ");
  publicationIdentityCache.set(item, text);
  return text;
}

/** The concrete advertised object, without broad parent categories. */
export function publicationSearchPrimaryText(item: Record<string, any>) {
  const cached = publicationPrimaryCache.get(item);
  if (cached !== undefined) return cached;

  const catalog = canonicalCatalogFields(item);
  const catalogPath = Array.isArray(catalog.catalogPath) ? catalog.catalogPath : [];
  const leaf = catalogPath.length ? catalogPath[catalogPath.length - 1] : "";
  const text = [item.title, item.name, catalogSubjectText(catalog.subcategory), leaf, item.offerActionLabel]
    .filter((entry) => typeof entry === "string")
    .join(" ");
  publicationPrimaryCache.set(item, text);
  return text;
}

/**
 * Structured fields that a user can intentionally search. Description and
 * generated tags are excluded so an incidental word cannot make an unrelated
 * publication eligible. Location and author fields remain searchable.
 */
export function publicationSearchStructuredText(item: Record<string, any>) {
  const cached = publicationStructuredCache.get(item);
  if (cached !== undefined) return cached;

  const text = [
    publicationSearchIdentityText(item),
    item.city,
    item.district,
    item.address,
    item.location?.address,
    item.authorName,
    item.customerName,
    item.userName,
    item.companyName,
    item.displayName,
  ]
    .filter((entry) => typeof entry === "string")
    .join(" ");
  publicationStructuredCache.set(item, text);
  return text;
}

const exactTitleScore = Number.MAX_SAFE_INTEGER;

// A matching title takes precedence over related terms in other catalog sections.
// Keep longer titles with the same phrase and use broad matching when there is no exact hit.
export function rankedPublications<T extends { title?: unknown }>(items: T[], scores: Map<T, number>, query: string) {
  const phrase = " " + normalizeSearchKeywords(query) + " ";
  const exact = items.some(item => scores.get(item) === exactTitleScore);
  const matches = exact
    ? items.filter(item => (" " + normalizeSearchKeywords(item.title) + " ").includes(phrase))
    : items;
  return matches.sort((a, b) => (scores.get(b) || 0) - (scores.get(a) || 0));
}

/**
 * Relevance for an actual listing/request. The complete query must match a
 * deliberate structured field; description and generated tags can only add a
 * small ranking bonus after that gate. This prevents “каток” from returning a
 * loader (and the reverse) because of a passing mention in a long description.
 */
export function publicationSearchRelevanceScore(
  item: Record<string, any>,
  query: unknown,
  catalogSection?: string
) {
  const normalizedQuery = normalizeSearchKeywords(query);
  if (!normalizedQuery) return 0;

  // A literal title does not have to pass the catalog synonym rules.
  if (normalizeSearchKeywords(item.title) === normalizedQuery) return exactTitleScore;
  const primaryText = publicationSearchPrimaryText(item);
  const primaryRequirements = queryRequirements(query).filter(
    (requirement) => requirement.primaryRequired
  );
  const primaryRequirementsScore = requirementsScore(
    primaryText,
    primaryRequirements
  );
  if (primaryRequirements.length && primaryRequirementsScore < 0) return -1;

  const identityText = publicationSearchIdentityText(item);
  const actionRequirements = queryActionRequirements(query);
  const actionScore = requirementsScore(primaryText, actionRequirements);

  const structuredScore = searchRelevanceScore(
    publicationSearchStructuredText(item),
    query, catalogSection
  );
  if (structuredScore < 0) return -1;

  const fullScore = searchRelevanceScore(publicationSearchText(item), query, catalogSection);
  const identityScore = searchRelevanceScore(identityText, query, catalogSection);
  return (
    structuredScore +
    Math.max(0, primaryRequirementsScore) * 4 +
    (actionRequirements.length && actionScore >= 0 ? 2_000 + actionScore : 0) +
    (identityScore >= 0 ? 3_000 + identityScore * 2 : 0) +
    (fullScore >= 0 ? Math.min(fullScore, 1_500) / 10 : 0)
  );
}

export function matchesPublicationSearch(item: Record<string, any>, query: unknown) {
  return publicationSearchRelevanceScore(item, query) >= 0;
}

export function publicationSearchText(item: Record<string, any>) {
  const cached = publicationFullTextCache.get(item);
  if (cached !== undefined) return cached;

  const text = [
    publicationSearchStructuredText(item),
    item.description,
    item.searchText,
    ...(Array.isArray(item.capabilities) ? item.capabilities : []),
    ...(Array.isArray(item.searchTags) ? item.searchTags : []),
  ]
    .filter((entry) => typeof entry === "string")
    .join(" ");
  publicationFullTextCache.set(item, text);
  return text;
}
