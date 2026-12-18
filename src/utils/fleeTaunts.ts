/** 逃げるNOボタンのセリフ。回数が増えるほど必死になっていく */

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)]!
}

const TIER_1 = [
  'え？無理〜',
  '捕まんないよ',
  'いやだいやだ',
  'こっち来ないで',
  'YES一択でしょ',
  '残念、ハズレ〜',
  'おっと危ない',
  'その指、見えてるよ',
  'はい、スカ〜',
] as const

const TIER_2 = [
  'まだやるの？',
  'しつこいなぁ',
  'もう諦めよ？',
  'YESなら一発で押せるのに',
  '指つかれない？',
  'ちょっと必死すぎ笑',
  '逃げ足には自信あるんだ',
  'NOに用はないでしょ？',
] as const

const TIER_3 = [
  'え、まだ？',
  '根性あるね…',
  'そろそろYESにしよ？',
  'ここまで来ると尊敬する',
  '手汗すごくない？',
  'NOに人生かけすぎ',
  'YESが寂しそうだよ',
  'ねぇ、ちょっと休憩しよ？',
] as const

const TIER_4 = [
  'ちょ、待って待って',
  'やばい、息切れしてきた',
  'もう体力が…',
  'そんなにNOがいいの…？',
  'あと少しで…いや捕まらない！',
  '足がもつれてきた…',
  'ぜぇ…ぜぇ…',
  'お願い、もう追いかけないで…',
] as const

export function pickFleeTaunt(count: number): string {
  if (count < 10) return pick(TIER_1)
  if (count < 25) return pick(TIER_2)
  if (count < 40) return pick(TIER_3)
  return pick(TIER_4)
}

/** 0.1% の偶然で捕まったとき */
const LUCKY_LINES = [
  'あれ…捕まった？',
  'えっ、ウソ、捕まった！？',
  '油断した…！',
  'まさかの一発…！？',
] as const

export function pickLuckyLine(): string {
  return pick(LUCKY_LINES)
}

/** 規定回数で根負けしたとき */
const EXHAUSTED_LINES = [
  '…はぁはぁ、捕まっちゃった',
  'もう走れない…負けた…',
  '根負けした…けど、話を聞いて！',
  '体力の限界…でもまだ諦めないよ',
  'しつこさに負けた…けど待って！',
] as const

export function pickExhaustedLine(): string {
  return pick(EXHAUSTED_LINES)
}
