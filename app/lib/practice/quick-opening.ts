// Curated conversation starters. The first utterance is deterministic so a learner
// can start recording without waiting for a language model or speech provider.
export const QUICK_OPENINGS = {
  restaurant: { opening: '您好！请问几位？', openingEn: 'Hello! How many people?', reply: '两位，谢谢。', pinyin: 'Liǎng wèi, xièxie.', meaning: 'Two people, thank you.' },
  introduction: { opening: '你好！你叫什么名字？', openingEn: 'Hello! What is your name?', reply: '你好！我叫小明。', pinyin: 'Nǐ hǎo! Wǒ jiào Xiǎomíng.', meaning: 'Hello! My name is Xiaoming. (Use your own name.)' },
  coffee: { opening: '你好！想喝点什么？', openingEn: 'Hello! What would you like to drink?', reply: '我要一杯咖啡。', pinyin: 'Wǒ yào yì bēi kāfēi.', meaning: 'I would like a cup of coffee.' },
  taxi: { opening: '您好！您去哪儿？', openingEn: 'Hello! Where are you going?', reply: '我去火车站。', pinyin: 'Wǒ qù huǒchēzhàn.', meaning: 'I am going to the train station.' },
} as const

export function quickOpening(scenario: string) {
  return Object.hasOwn(QUICK_OPENINGS, scenario) ? QUICK_OPENINGS[scenario as keyof typeof QUICK_OPENINGS] : null
}
