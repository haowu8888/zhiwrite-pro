/**
 * 各论文类型的写作配置：大纲结构、正文写法、引用密度和文献检索规模。
 * references.maxQueries 含题目本身那一次检索，其余用大纲给出的关键词。
 */
const ABSTRACT_RULE = '“摘要”一章只概括研究目的、方法、主要发现和结论，不展开论证、不引用文献，末尾单独一行写“关键词：”加 3-5 个关键词。';

export const PAPER_PROFILES = Object.freeze({
  course: Object.freeze({
    label: '课程论文',
    outline: '结构精简：引言（问题与写作目的）→ 2-3 个分析论述章节 → 结论；不设摘要、文献综述和研究方法章节。',
    writing: Object.freeze([
      '围绕课程涉及的理论或知识点，用理论解释具体问题，不追求系统的实证研究。',
      '论述完整、层次清楚即可，不必写研究方法和研究局限。'
    ]),
    citationHint: '本章引用 1-3 处为宜',
    references: Object.freeze({ maxReferences: 10, maxQueries: 3 })
  }),
  thesis: Object.freeze({
    label: '本科毕业论文',
    outline: '结构完整：摘要 → 引言（研究背景、意义、研究内容与方法）→ 文献综述或相关理论基础 → 研究设计或分析框架 → 现状分析或实证分析（可分多章）→ 对策建议（应用型选题）→ 结论与展望（含研究不足）。',
    writing: Object.freeze([
      ABSTRACT_RULE,
      '研究方法和研究设计部分说明采用的方法、数据来源和分析思路；没有真实数据时写“[待补充数据]”，不虚构样本和结果。',
      '结论章节回应引言提出的研究问题，并写出研究不足和后续方向。'
    ]),
    citationHint: '文献综述和理论章节引用 4-8 处，其他章节 2-4 处，摘要和结论不引用',
    references: Object.freeze({ maxReferences: 20, maxQueries: 4 })
  }),
  journal: Object.freeze({
    label: '期刊论文',
    outline: '按期刊惯例：摘要 → 引言（问题提出、已有研究简评与本文的边际贡献）→ 理论分析与研究假设或分析框架 → 研究设计（数据、变量、方法）→ 结果与讨论 → 结论与启示；篇幅紧凑，不单设冗长的背景章节。',
    writing: Object.freeze([
      ABSTRACT_RULE,
      '引言开门见山，点明已有研究的不足和本文的边际贡献，不铺陈宏大背景。',
      '讨论部分把结果与已有文献对照，说明一致或不一致的可能原因。'
    ]),
    citationHint: '引言和理论分析章节引用 4-8 处，其他章节 2-4 处，摘要和结论不引用',
    references: Object.freeze({ maxReferences: 20, maxQueries: 4 })
  }),
  review: Object.freeze({
    label: '文献综述',
    outline: '综述结构：引言（综述主题、范围和文献来源）→ 按研究主题、理论视角或研究方法划分 3-5 个主题章节（不按年份、不逐篇罗列）→ 研究述评（共识、分歧与不足）→ 未来研究展望；不设摘要、研究方法和实证章节。',
    writing: Object.freeze([
      '主题章节要归纳、比较多篇文献的观点、方法和结论，说明它们之间的联系与分歧，不要一篇一篇复述摘要。',
      '以评述已有研究为主，作者本人的判断集中放在述评和展望中，并以文献为依据。',
      '述评与展望要具体指出研究空白和可行的研究方向，不写“有待进一步研究”这类空话。'
    ]),
    citationHint: '主题章节和述评章节引用 6-12 处，引言和展望 2-4 处',
    references: Object.freeze({ maxReferences: 30, maxQueries: 6 })
  })
});

export function paperProfile(paperType) {
  if (!Object.hasOwn(PAPER_PROFILES, paperType)) throw new Error(`未知的论文类型：${paperType}`);
  return PAPER_PROFILES[paperType];
}
