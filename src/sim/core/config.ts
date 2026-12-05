// Every tunable number in the simulation lives here.
export interface SimConfig {
  seed: number;
  width: number;
  height: number;

  // time
  ticksPerDay: number;
  daysPerYear: number;

  // world generation
  seaLevel: number;
  riverSources: number;
  landBias: number; // added to elevation before shaping (changes continent shapes)
  landFraction: number; // share of the map above sea level
  continents: number; // 1, or 2 = two landmasses split by an ocean channel, one founding group on each
  eastFertility: number; // food capacity multiplier for the eastern half (rich vs poor scenarios)

  // vegetation
  foodRegrow: number; // fraction of cap regrown per day at growth = 1
  woodRegrow: number;
  winterDecay: number; // fraction of tile food lost per day at growth = 0
  growthMult: number; // global multiplier (famine / lush scenarios)

  // population
  initialPop: number;
  initialGroups: number;
  maxAgents: number; // safety limit only

  // needs (per tick, at metabolism = 1)
  hungerRate: number;
  thirstRate: number;
  energyRate: number;
  starveDamage: number;
  thirstDamage: number;
  exposureDamage: number;
  healRate: number;
  mealValue: number; // fullness per food unit
  carryBase: number;

  // life history (years)
  infantYears: number;
  childYears: number;
  maturityBase: number;
  lifespanMin: number;
  lifespanMax: number;
  fertileEnd: number;
  pregnancyDays: number;
  birthGapYears: number;
  lifespanMult: number; // scenario knob

  // genetics
  mutationSd: number;

  // structures
  hutWoodCost: number;
  hutStore: number;
  hutBuildTicks: number;
  settlementMinHuts: number;
  settlementMinPop: number; // residents needed before a hut cluster counts as founded
  settlementLinkDist: number;

  // knowledge
  discovery: number; // multiplier on all discovery chances; 0 = nothing is ever discovered
  discoverFarming: number; // chance per tick spent harvesting
  teachChance: number; // per conversation, per thing the other does not know
  teachChildDaily: number; // per day a child spends near a parent
  learnAge: number; // years
  // farming
  sowSeed: number; // food put in the ground per field
  sowTicks: number;
  farmCap: number; // food a field can hold
  farmGrowth: number; // growth-rate multiplier on a field
  farmWaterDist: number;
  farmFallowYears: number; // a field no farmer works for this long goes wild
  fieldsPerHousehold: number;

  // wild animals
  animalDensity: number; // founding animals per fertile tile
  animalStep: number; // ticks between an animal's moves
  animalGraze: number; // most food eaten per move
  animalStubble: number; // food a grazer leaves on a tile
  animalMetab: number; // fat burned per move
  animalGain: number; // fat gained per unit of food
  animalBreedFat: number;
  animalBreedChance: number; // per move, when fat enough
  animalMaxAge: number; // years
  maxAnimals: number; // safety limit only
  meatValue: number; // food from a fat animal
  huntBase: number; // chance a strike lands, before speed and tools
  huntPatience: number; // ticks before a hunter gives up the chase

  // sickness
  plagueDays: number; // how long a person stays sick
  plagueDamage: number; // health lost per tick while sick
  plagueSpread: number; // chance per day of passing it to each person within reach
  plagueReach: number; // tiles
  plagueImmuneYears: number;
  // drought and meteor
  droughtYears: number;
  droughtGrowth: number; // growth multiplier on drought-struck land
  droughtDecay: number; // share of standing food lost per day there
  meteorDepth: number; // how far the ground is driven down at the centre

  // belief
  faithWitness: number; // gained by seeing a miracle
  faithTalk: number; // share of the gap closed when a doubter talks with a believer
  faithDoubt: number; // share of the gap the believer loses in the same talk
  faithChildDaily: number; // share of the gap to a nearby parent closed per day
  faithDecayYear: number; // lost per year with nothing to sustain it
  faithBond: number; // extra affinity between two believers who spend time together
  prayThreshold: number; // faith needed before someone in trouble will pray
  prayTicks: number;
  prayerWindowDays: number; // how long a prayer waits for an answer
  prophetMax: number; // living people the god can have spoken to at one time
  prophetFaith: number; // a prophet's faith never falls below this
  preachUrge: number; // how strongly a prophet wants to preach, against gathering and company
  preachGain: number; // share of the gap in faith a sermon closes, at full strength
  preachReach: number; // tiles around the listener within which others hear it too
  preachTicks: number;
  preachRestDays: number; // between a prophet's sermons (three times as long for a follower told to carry the word)
  creedFloor: number; // faith needed to take up a commandment
  creedTalk: number; // chance per conversation that a commandment passes, times the teller's faith
  creedRift: number; // affinity lost when two people who hold different commandments talk
  creedGive: number; // food a full follower of "Feed the hungry" hands to a hungry person
  creedPeace: number; // how far "Shed no blood" lowers the will to fight or steal, at full faith
  creedMultiply: number; // how far "Fill the earth" raises the wish for children, at full faith
  creedTell: number; // a follower told to carry the word preaches with this share of a prophet's urge and effect
  faithAnswered: number;
  faithUnanswered: number;

  // conflict
  conflict: number; // 0 = no one ever steals or fights; scales the urge to do either
  raidHunger: number; // hunger urgency above which someone with nothing will think of stealing
  raidMinFood: number; // a hut holding less than this is not worth robbing
  raidReach: number; // tiles beyond sight within which a hut's whereabouts are known
  raidWitness: number; // tiles within which someone awake sees the thief
  robbedRel: number; // affinity an owner loses for a thief they saw
  feudPatch: number; // hostility between two settlements when their people strip the same patch bare
  feudRaid: number; // ... when a theft is witnessed
  feudKill: number; // ... when one kills another
  feudDecayYear: number;
  feudMax: number;
  warThreshold: number; // hostility at which two settlements' people attack each other on sight
  peaceThreshold: number; // hostility below which a war is over
  warZeal: number; // urge to attack an enemy in a war, against 1 for a personal grudge
  fightHit: number; // chance a blow lands
  fightDamage: number; // health lost to a blow from an average-sized, bare-handed person
  fightSettle: number; // chance per landed blow that an ordinary grudge is satisfied
  fightPatience: number; // ticks before an attacker gives up a chase
  fleeDist: number; // tiles someone runs
  fleeTicks: number; // how long after a blow the attacker is still feared

  // making things (systems/craft.ts)
  invention: number; // 0 = no one ever tries to make anything; scales the urge to try
  tinkerTicks: number; // time one attempt takes
  tinkerUrge: number; // how strongly a fed, rested adult wants to try something, against gathering and company
  tinkerRestDays: number; // days before the same person tries something again (divided by `invention`)
  craftTicks: number; // time to make something already known
  craftReach: number; // tiles within which raw materials are fetched
  craftWood: number; // wood taken from a tree for each wooden part
  craftWorth: number; // a known thing is made only if it would be this much better than what they hold
  craftRetryDays: number; // wait before trying again to make something that could not be made here
  craftNotable: number; // a recipe made this many times is recorded when the last person who knows it dies
  recipeMaxSize: number; // largest tree of operations anyone can hold in mind
  recipeCap: number; // ways of making things one person can remember
  itemCap: number; // made things one person carries
  itemLife: number; // uses a thing of average toughness and hardness lasts
  dailyWear: number; // uses' worth of wear per day on things worn or carried
  stockCap: number; // bones, hides and sinews a hunter keeps, each
  useCut: number; // harvest and wood-cutting speed: 1 + useCut x the item's cutting score
  useHunt: number; // added to the chance a hunting strike lands
  useStrike: number; // damage in a fight: 1 + useStrike x score
  useDig: number; // sowing speed and how much land a household keeps: 1 + useDig x score
  useCarry: number; // carrying capacity: 1 + useCarry x score
  useStore: number; // hut store: 1 + useStore x the best score among its owners
  useWarm: number; // share of cold damage a perfect garment would stop
  useCook: number; // meal value: 1 + useCook x score

  // rule: leaders, halls, palisades, kingdoms, captives (systems/society.ts)
  society: number; // 0 = none of it ever arises
  leaderMinPop: number; // people a settlement needs before anyone leads it
  leaderStanding: number; // summed regard of the other adults that makes someone its leader
  hallMinPop: number; // people before a leader has a hall raised
  hallWood: number;
  hallStore: number; // food a hall holds
  hallShare: number; // a household gives to the hall once its own store is this full (share of what it can hold)
  hallThanks: number; // regard for the leader gained by someone who eats from the hall
  houseWood: number; // wood to make a hut a house
  houseStore: number; // a house stores this many times what a hut does
  houseFull: number; // how full a hut's store must be before its owners think of enlarging it
  houseMin: number; // owners and dependent children it must shelter
  workUrge: number; // how strongly a fed adult wants to carry wood to the settlement's works, against gathering and company
  workFear: number; // times that while the settlement is at war
  workTicks: number; // time to hand over wood or set one stake
  wallMinPop: number;
  wallFear: number; // hostility with any other settlement at which a leader has a palisade begun
  wallMargin: number; // tiles between the outermost huts and the stakes
  wallWood: number; // wood per stake
  wallDeter: number; // how much less a hut inside a palisade tempts a thief (everyone there will know who did it)
  submitDead: number; // people lost in a war (killed or carried off) before a side will give in
  submitRatio: number; // ... and how many times the enemy's losses that must be
  tributeHead: number; // food owed to the lord per person per year
  tributeGrudge: number; // hostility toward the lord per unit of food carried to them
  revoltOdds: number; // a subject breaks away once it has this many times its lord's people
  revoltAnger: number; // ... and this much hostility toward it
  captureHealth: number; // an enemy beaten below this health may be taken alive
  captureChance: number;
  captiveYears: number; // years after which a captive is let go
  captiveRation: number; // hunger urgency above which a captive may eat from the master's store
  watchReach: number; // tiles within which a free adult of the household's settlement sees a captive
  escapeUrge: number;
  escapeDist: number; // tiles from the master's hut at which a captive is out of reach
  escapeRestDays: number; // between attempts to run
  creedFree: number; // how far "Hold no one captive" lowers the chance of taking a captive, at full faith
}

export const DEFAULT_CONFIG: SimConfig = {
  seed: 1,
  width: 256,
  height: 256,

  ticksPerDay: 20,
  daysPerYear: 24,

  seaLevel: 0.42,
  riverSources: 60,
  landBias: 0,
  landFraction: 0.4,
  continents: 1,
  eastFertility: 1,

  foodRegrow: 0.11,
  woodRegrow: 0.004,
  winterDecay: 0.03,
  growthMult: 1,

  initialPop: 48,
  initialGroups: 3,
  maxAgents: 6000,

  hungerRate: 1 / 110,
  thirstRate: 1 / 70,
  energyRate: 1 / 32,
  starveDamage: 1 / 100,
  thirstDamage: 1 / 50,
  exposureDamage: 1 / 260,
  healRate: 1 / 120,
  mealValue: 0.25,
  carryBase: 6,

  infantYears: 2,
  childYears: 9,
  maturityBase: 14,
  lifespanMin: 45,
  lifespanMax: 85,
  fertileEnd: 44,
  pregnancyDays: 18,
  birthGapYears: 1.6,
  lifespanMult: 1,

  mutationSd: 0.045,

  hutWoodCost: 6,
  hutStore: 40,
  hutBuildTicks: 8,
  settlementMinHuts: 3,
  settlementMinPop: 6,
  settlementLinkDist: 6,

  discovery: 1,
  discoverFarming: 1e-5,
  teachChance: 0.12,
  teachChildDaily: 0.03,
  learnAge: 5,
  sowSeed: 1,
  sowTicks: 6,
  farmCap: 5,
  farmGrowth: 1.6,
  farmWaterDist: 12,
  farmFallowYears: 2,
  fieldsPerHousehold: 8,

  animalDensity: 0.004,
  animalStep: 4,
  animalGraze: 0.22,
  animalStubble: 0.45,
  animalMetab: 0.012,
  animalGain: 0.16,
  animalBreedFat: 0.8,
  animalBreedChance: 0.008,
  animalMaxAge: 12,
  maxAnimals: 5000,
  meatValue: 5,
  huntBase: 0.3,
  huntPatience: 60,

  plagueDays: 12,
  plagueDamage: 1 / 290,
  plagueSpread: 0.1,
  plagueReach: 2,
  plagueImmuneYears: 8,
  droughtYears: 3,
  droughtGrowth: 0.1,
  droughtDecay: 0.03,
  meteorDepth: 0.14,

  faithWitness: 0.4,
  faithTalk: 0.1,
  faithDoubt: 0.02,
  faithChildDaily: 0.02,
  faithDecayYear: 0.03,
  faithBond: 0.5,
  prayThreshold: 0.25,
  prayTicks: 6,
  prayerWindowDays: 3,
  prophetMax: 3,
  prophetFaith: 0.9,
  preachUrge: 0.7,
  preachGain: 0.3,
  preachReach: 2,
  preachTicks: 4,
  preachRestDays: 1,
  creedFloor: 0.25,
  creedTalk: 0.5,
  creedRift: 0.04,
  creedGive: 1.5,
  creedPeace: 0.9,
  creedMultiply: 0.6,
  creedTell: 0.5,
  faithAnswered: 0.3,
  faithUnanswered: 0.12,

  conflict: 1,
  raidHunger: 0.4,
  raidMinFood: 2,
  raidReach: 4,
  raidWitness: 4,
  robbedRel: 0.4,
  feudPatch: 0.004,
  feudRaid: 0.08,
  feudKill: 0.25,
  feudDecayYear: 0.12,
  feudMax: 1.6,
  warThreshold: 1,
  peaceThreshold: 0.4,
  warZeal: 0.45,
  fightHit: 0.5,
  fightDamage: 0.11,
  fightSettle: 0.25,
  fightPatience: 30,
  fleeDist: 10,
  fleeTicks: 40,

  invention: 1,
  tinkerTicks: 12,
  tinkerUrge: 0.3,
  tinkerRestDays: 8,
  craftTicks: 8,
  craftReach: 6,
  craftWood: 0.3,
  craftWorth: 0.1,
  craftRetryDays: 12,
  craftNotable: 5,
  recipeMaxSize: 15,
  recipeCap: 12,
  itemCap: 8,
  itemLife: 300,
  dailyWear: 2,
  stockCap: 3,
  useCut: 0.6,
  useHunt: 0.3,
  useStrike: 1,
  useDig: 1,
  useCarry: 0.8,
  useStore: 2,
  useWarm: 0.7,
  useCook: 0.3,

  society: 1,
  leaderMinPop: 20,
  leaderStanding: 3,
  hallMinPop: 28,
  hallWood: 24,
  hallStore: 300,
  hallShare: 0.5,
  hallThanks: 0.04,
  houseWood: 12,
  houseStore: 2,
  houseFull: 0.6,
  houseMin: 4,
  workUrge: 0.5, workFear: 1.3,
  workTicks: 4,
  wallMinPop: 30,
  wallFear: 0.3,
  wallMargin: 2,
  wallWood: 2,
  wallDeter: 0.35,
  submitDead: 5,
  submitRatio: 1.5,
  tributeHead: 1,
  tributeGrudge: 0.01,
  revoltOdds: 1.2,
  revoltAnger: 0.5,
  captureHealth: 0.45,
  captureChance: 0.6,
  captiveYears: 8,
  captiveRation: 0.5,
  watchReach: 5,
  escapeUrge: 0.4,
  escapeDist: 25,
  escapeRestDays: 40,
  creedFree: 0.9,
};

export const ticksPerYear = (c: SimConfig) => c.ticksPerDay * c.daysPerYear;
export const SEASON_NAMES = ['Spring', 'Summer', 'Autumn', 'Winter'] as const;
