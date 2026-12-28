import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { parseCsvObjects } from './src/lib/csv.ts';
import { matchReviewKeywords } from './src/lib/keywordMatcher.ts';
import type {
  ActionRoadmapRow,
  CategoryKeywordsMap,
  CategorySummaryRow,
  DecisionAgentResponse,
  GeminiAnalysisResult,
  OptionSwot,
  ReviewAnalysisResponse,
} from './src/lib/types.ts';

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.cwd(), 'public/assets/aistudio');

function loadKeywords(): CategoryKeywordsMap {
  const filePath = path.join(DATA_DIR, 'category_keywords_ee92e08d.json');
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as CategoryKeywordsMap;
}

function loadRoadmap(): ActionRoadmapRow[] {
  const filePath = path.join(DATA_DIR, 'action_roadmap_2d7bf7b6.csv');
  const rows = parseCsvObjects(fs.readFileSync(filePath, 'utf8'));
  return rows.map((r) => ({
    Priority: r.Priority ?? '',
    Initiative: r.Initiative ?? '',
    Target_Owner: r.Target_Owner ?? '',
    Effort: r.Effort ?? '',
    Impact: r.Impact ?? '',
    Baseline_Metric: r.Baseline_Metric ?? '',
    Target_KPI_90d: r.Target_KPI_90d ?? '',
  }));
}

function loadSummary(): CategorySummaryRow[] {
  const filePath = path.join(DATA_DIR, 'category_summary_94a2d48b.csv');
  const rows = parseCsvObjects(fs.readFileSync(filePath, 'utf8'));
  return rows.map((r) => ({
    final_category: r.final_category ?? '',
    reviews: Number(r.reviews) || 0,
    pct_share: Number(r.pct_share) || 0,
    avg_sentiment: Number(r.avg_sentiment) || 0,
    avg_thumbs_up: Number(r.avg_thumbs_up) || 0,
    total_thumbs_up: Number(r.total_thumbs_up) || 0,
    avg_severity: Number(r.avg_severity) || 0,
    avg_words: Number(r.avg_words) || 0,
    cosine_core: Number(r.cosine_core) || 0,
    knn_imputed: Number(r.knn_imputed) || 0,
  }));
}

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('API_KEY_INVALID') || raw.includes('400')) {
    return {
      status: 502,
      message:
        'Gemini rejected the API key or request format. Check GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return {
      status: 502,
      message:
        'Gemini API permission was denied. Verify the API key configured in Settings > Secrets.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message: 'Gemini API rate limit or quota was exceeded. Please try again shortly.',
    };
  }
  return {
    status: 502,
    message: `Gemini API error: ${raw}`,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  const keywordsMap = loadKeywords();
  const roadmapRows = loadRoadmap();
  const summaryRows = loadSummary();
  const validCategories = [...Object.keys(keywordsMap), 'Unspecified'];
  const validOwners = roadmapRows.map((r) => r.Target_Owner).filter(Boolean);
  const indexedRoadmap = roadmapRows.map((row, idx) => ({
    id: `opt_${idx + 1}`,
    ...row,
  }));

  app.get('/api/guide-pdf', (_req, res) => {
    const pdfPath = path.resolve(process.cwd(), 'public/MMT_Review_Prioritizer_Guide.pdf');
    if (!fs.existsSync(pdfPath)) {
      res.status(404).json({ error: 'PDF guide file not found on server.' });
      return;
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="MMT_Review_Prioritizer_Guide.pdf"'
    );
    res.sendFile(pdfPath);
  });

  app.post('/api/analyze-review', async (req, res) => {
    const rawReview = typeof req.body?.review === 'string' ? req.body.review : '';
    const review = rawReview.trim();

    if (!review) {
      res.status(400).json({ error: 'Please enter a review before analysing.' });
      return;
    }

    if (review.length > 4000) {
      res.status(400).json({
        error: 'Review is too long. Please keep it under 4,000 characters.',
      });
      return;
    }

    const keywordResult = matchReviewKeywords(review, keywordsMap);
    const decisionSource: 'keywords' | 'gemini' = keywordResult.hasClearWinner
      ? 'keywords'
      : 'gemini';

    const ai = createGeminiClient();
    if (!ai) {
      const payload: ReviewAnalysisResponse = {
        review,
        decision_source: decisionSource,
        final_category: keywordResult.winningCategory ?? 'Unspecified',
        keyword_result: keywordResult,
        gemini_result: null,
        gemini_error:
          'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to enable sentiment, issue extraction, owner routing, and Gemini category fallback.',
        available_owners: validOwners,
      };
      res.status(503).json(payload);
      return;
    }

    const roadmapContext = roadmapRows
      .map(
        (r) =>
          `- [${r.Priority}] Owner: "${r.Target_Owner}" | Initiative: ${r.Initiative}`
      )
      .join('\n');

    const keywordSummary = keywordResult.matchesByCategory.length
      ? keywordResult.matchesByCategory
          .map(
            (m) =>
              `- ${m.category}: ${m.uniqueKeywords.length} unique (${m.uniqueKeywords.join(', ')})`
          )
          .join('\n')
      : 'None';

    const systemInstruction = `You analyse MakeMyTrip 1-star app reviews for a student NLP project on Generative AI-Based Customer Complaint Intelligence and Service Recovery Optimization.
Always return strict JSON matching the schema. Never invent external statistics, refund amounts, ticket IDs, or timelines not mentioned in the review.

Allowed categories (pick exactly one for "category"):
${validCategories.map((c) => `- "${c}"`).join('\n')}

Owner teams from action_roadmap.csv (pick exactly one for "suggested_owner" if the review clearly fits one team's initiative, otherwise return "None"):
${roadmapContext}

Guidance:
- "category": choose the single best category from the allowed list. Use "Unspecified" if the review gives no concrete complaint cause (e.g. "worst app", "very bad").
- "sentiment": numeric score from -1.0 (extremely negative) to +1.0 (positive / accidental 1-star).
- "severity_score": numeric complaint severity score from 0 to 100 based on financial risk, service failure, unresolved escalation, travel disruption, and emotional urgency expressed in the review.
- "severity_tier": "High" (67-100), "Medium" (34-66), or "Low" (0-33), consistent with severity_score.
- "root_cause": one concise sentence explaining the probable underlying process or service failure behind this complaint.
- "issues": concise array of distinct complaint issues actually mentioned in the review text (0 to 6 short phrases).
- "suggested_owner": must be one of the exact Owner strings listed above, or "None" if no roadmap team directly fits.
- "owner_rationale": one concise sentence explaining why that owner fits or why none fits.
- "recovery_action": one concise, concrete service-recovery step the team should take next for this customer (e.g. escalate to live agent, share refund ARN status, verify booking with partner).
- "draft_reply": a brief, empathetic, professional 2-4 sentence customer response acknowledging the issue and outlining the recovery step without inventing refund promises, amounts, phone numbers, or URLs.
- "reasoning": one concise sentence explaining the category choice.`;

    const prompt = `Review text:
"""
${review}
"""

Step 1 keyword matches found:
${keywordSummary}
Keyword decision status: ${
      keywordResult.hasClearWinner
        ? `Clear winner (${keywordResult.winningCategory}).`
        : 'No single clear keyword winner — you must choose the final category.'
    }`;

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: systemInstruction,
        input: prompt,
        store: false,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              category: {
                type: 'string',
                enum: validCategories,
              },
              sentiment: {
                type: 'number',
                minimum: -1,
                maximum: 1,
              },
              severity_score: {
                type: 'number',
                minimum: 0,
                maximum: 100,
              },
              severity_tier: {
                type: 'string',
                enum: ['High', 'Medium', 'Low'],
              },
              root_cause: { type: 'string' },
              issues: {
                type: 'array',
                items: { type: 'string' },
              },
              suggested_owner: {
                type: 'string',
                enum: [...validOwners, 'None'],
              },
              owner_rationale: { type: 'string' },
              recovery_action: { type: 'string' },
              draft_reply: { type: 'string' },
              reasoning: { type: 'string' },
            },
            required: [
              'category',
              'sentiment',
              'severity_score',
              'severity_tier',
              'root_cause',
              'issues',
              'suggested_owner',
              'owner_rationale',
              'recovery_action',
              'draft_reply',
              'reasoning',
            ],
          },
        },
      });

      const rawJson = interaction.output_text?.trim();
      if (!rawJson) {
        throw new Error('Gemini returned an empty response.');
      }

      const parsed = JSON.parse(rawJson) as {
        category: string;
        sentiment: number;
        severity_score: number;
        severity_tier: string;
        root_cause: string;
        issues: string[];
        suggested_owner: string;
        owner_rationale: string;
        recovery_action: string;
        draft_reply: string;
        reasoning: string;
      };

      const clampedSentiment = Math.max(-1, Math.min(1, Number(parsed.sentiment) || 0));
      const clampedSeverity = Math.max(0, Math.min(100, Number(parsed.severity_score) || 0));
      const sanitizedTier: 'High' | 'Medium' | 'Low' =
        parsed.severity_tier === 'High' ||
        parsed.severity_tier === 'Medium' ||
        parsed.severity_tier === 'Low'
          ? parsed.severity_tier
          : clampedSeverity >= 67
          ? 'High'
          : clampedSeverity >= 34
          ? 'Medium'
          : 'Low';
      const sanitizedCategory = validCategories.includes(parsed.category)
        ? parsed.category
        : 'Unspecified';
      const sanitizedOwner = validOwners.includes(parsed.suggested_owner)
        ? parsed.suggested_owner
        : null;

      const geminiResult: GeminiAnalysisResult = {
        category: sanitizedCategory,
        sentiment: Number(clampedSentiment.toFixed(2)),
        severity_score: Number(clampedSeverity.toFixed(0)),
        severity_tier: sanitizedTier,
        root_cause: String(parsed.root_cause || '').trim(),
        issues: Array.isArray(parsed.issues)
          ? parsed.issues.map((i) => String(i).trim()).filter(Boolean)
          : [],
        suggested_owner: sanitizedOwner,
        owner_rationale: String(parsed.owner_rationale || '').trim(),
        recovery_action: String(parsed.recovery_action || '').trim(),
        draft_reply: String(parsed.draft_reply || '').trim(),
        reasoning: String(parsed.reasoning || '').trim(),
      };

      const payload: ReviewAnalysisResponse = {
        review,
        decision_source: decisionSource,
        final_category: keywordResult.hasClearWinner
          ? (keywordResult.winningCategory as string)
          : geminiResult.category,
        keyword_result: keywordResult,
        gemini_result: geminiResult,
        gemini_error: null,
        available_owners: validOwners,
      };

      res.json(payload);
    } catch (err) {
      const formatted = formatGeminiError(err);
      const payload: ReviewAnalysisResponse = {
        review,
        decision_source: decisionSource,
        final_category: keywordResult.winningCategory ?? 'Unspecified',
        keyword_result: keywordResult,
        gemini_result: null,
        gemini_error: formatted.message,
        available_owners: validOwners,
      };
      res.status(formatted.status).json(payload);
    }
  });

  app.post('/api/decision-agent', async (req, res) => {
    const rawQuestion = typeof req.body?.question === 'string' ? req.body.question : '';
    const question = rawQuestion.trim();
    const objective =
      typeof req.body?.objective === 'string' && req.body.objective.trim()
        ? req.body.objective.trim()
        : 'Balanced impact vs. effort';
    const constraint =
      typeof req.body?.constraint === 'string' ? req.body.constraint.trim() : '';
    const rawOptionIds: unknown[] = Array.isArray(req.body?.optionIds)
      ? req.body.optionIds
      : [];

    if (!question) {
      res.status(400).json({ error: 'Please enter a decision question before running the agent.' });
      return;
    }

    if (question.length > 600) {
      res.status(400).json({ error: 'Decision question must be under 600 characters.' });
      return;
    }

    if (constraint.length > 800) {
      res.status(400).json({ error: 'Context / constraints must be under 800 characters.' });
      return;
    }

    const selectedOptions = indexedRoadmap.filter((o) =>
      rawOptionIds.includes(o.id)
    );

    if (selectedOptions.length < 2) {
      res.status(400).json({
        error: 'Please select at least 2 options from action_roadmap.csv to compare.',
      });
      return;
    }

    const ai = createGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to run the AI Decision Agent.',
      });
      return;
    }

    const optionIds = selectedOptions.map((o) => o.id);
    const totalReviews = summaryRows.reduce((sum, r) => sum + r.reviews, 0);

    const summaryContext = summaryRows
      .map(
        (r) =>
          `- ${r.final_category}: reviews=${r.reviews} (${r.pct_share}%), avg_sentiment=${r.avg_sentiment}, avg_thumbs_up=${r.avg_thumbs_up}, total_thumbs_up=${r.total_thumbs_up}, avg_severity=${r.avg_severity}, avg_words=${r.avg_words}, cosine_core=${r.cosine_core}, knn_imputed=${r.knn_imputed}`
      )
      .join('\n');

    const optionsContext = selectedOptions
      .map(
        (o) =>
          `- ID: ${o.id} | Priority: ${o.Priority} | Initiative: ${o.Initiative} | Owner: ${o.Target_Owner} | Effort: ${o.Effort} | Impact: ${o.Impact} | Baseline: ${o.Baseline_Metric} | 90d KPI: ${o.Target_KPI_90d}`
      )
      .join('\n');

    const systemInstruction = `You are a data-driven Decision Agent for the MakeMyTrip 1-Star Review Prioritizer student NLP project.
Your job is to evaluate the selected options from action_roadmap.csv strictly using the provided real data from category_summary.csv (${totalReviews.toLocaleString()} reviews) and action_roadmap.csv.

CRITICAL GROUNDING RULES:
- Cite ONLY numbers explicitly present in the datasets below. NEVER invent budgets, rupee losses, headcount, timelines beyond the CSV's 90-day KPIs, or unstated survey stats.
- Produce a thorough, honest SWOT analysis (2 concise, concrete bullet points for each of Strengths, Weaknesses, Opportunities, and Threats) for EVERY selected option.
- Note data limitations where relevant (e.g., 32.77% Unspecified reviews, KNN-imputed rows vs cosine_core, and that live prototype accuracy is not human-validated).
- Choose exactly one "recommended_option_id" from the provided IDs: ${optionIds.join(', ')}.
- Return valid JSON strictly matching the schema.`;

    const prompt = `Decision question:
${question}

Optimization objective:
${objective}

Additional team context / constraints:
${constraint || 'None provided.'}

Selected options to evaluate (MUST include SWOT for every single ID below):
${optionsContext}

Real dataset summary (category_summary.csv, ${totalReviews.toLocaleString()} total 1-star reviews):
${summaryContext}`;

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: systemInstruction,
        input: prompt,
        store: false,
        generation_config: { thinking_level: 'medium' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              recommended_option_id: {
                type: 'string',
                enum: optionIds,
              },
              decision_statement: { type: 'string' },
              data_rationale: { type: 'string' },
              data_points_cited: {
                type: 'array',
                items: { type: 'string' },
              },
              tradeoffs_and_risks: {
                type: 'array',
                items: { type: 'string' },
              },
              options_swot: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    option_id: {
                      type: 'string',
                      enum: optionIds,
                    },
                    fit_summary: { type: 'string' },
                    strengths: { type: 'array', items: { type: 'string' } },
                    weaknesses: { type: 'array', items: { type: 'string' } },
                    opportunities: { type: 'array', items: { type: 'string' } },
                    threats: { type: 'array', items: { type: 'string' } },
                  },
                  required: [
                    'option_id',
                    'fit_summary',
                    'strengths',
                    'weaknesses',
                    'opportunities',
                    'threats',
                  ],
                },
              },
            },
            required: [
              'recommended_option_id',
              'decision_statement',
              'data_rationale',
              'data_points_cited',
              'tradeoffs_and_risks',
              'options_swot',
            ],
          },
        },
      });

      const rawJson = interaction.output_text?.trim();
      if (!rawJson) {
        throw new Error('Gemini returned an empty decision response.');
      }

      const parsed = JSON.parse(rawJson) as {
        recommended_option_id: string;
        decision_statement: string;
        data_rationale: string;
        data_points_cited: string[];
        tradeoffs_and_risks: string[];
        options_swot: Array<{
          option_id: string;
          fit_summary: string;
          strengths: string[];
          weaknesses: string[];
          opportunities: string[];
          threats: string[];
        }>;
      };

      const recommendedOpt =
        selectedOptions.find((o) => o.id === parsed.recommended_option_id) ??
        selectedOptions[0];

      // Guarantee every selected option maps cleanly with its exact CSV metadata.
      const mergedSwots: OptionSwot[] = selectedOptions.map((opt) => {
        const aiSwot = (parsed.options_swot || []).find(
          (s) => s.option_id === opt.id
        );
        return {
          option_id: opt.id,
          initiative: opt.Initiative,
          priority: opt.Priority,
          target_owner: opt.Target_Owner,
          effort: opt.Effort,
          impact: opt.Impact,
          baseline_metric: opt.Baseline_Metric,
          target_kpi_90d: opt.Target_KPI_90d,
          fit_summary: String(aiSwot?.fit_summary ?? '').trim(),
          strengths: Array.isArray(aiSwot?.strengths)
            ? aiSwot.strengths.map((x) => String(x).trim()).filter(Boolean)
            : [],
          weaknesses: Array.isArray(aiSwot?.weaknesses)
            ? aiSwot.weaknesses.map((x) => String(x).trim()).filter(Boolean)
            : [],
          opportunities: Array.isArray(aiSwot?.opportunities)
            ? aiSwot.opportunities.map((x) => String(x).trim()).filter(Boolean)
            : [],
          threats: Array.isArray(aiSwot?.threats)
            ? aiSwot.threats.map((x) => String(x).trim()).filter(Boolean)
            : [],
        };
      });

      const responsePayload: DecisionAgentResponse = {
        question,
        objective,
        constraint,
        recommended_option_id: recommendedOpt.id,
        recommended_initiative: recommendedOpt.Initiative,
        decision_statement: String(parsed.decision_statement || '').trim(),
        data_rationale: String(parsed.data_rationale || '').trim(),
        data_points_cited: Array.isArray(parsed.data_points_cited)
          ? parsed.data_points_cited.map((x) => String(x).trim()).filter(Boolean)
          : [],
        tradeoffs_and_risks: Array.isArray(parsed.tradeoffs_and_risks)
          ? parsed.tradeoffs_and_risks.map((x) => String(x).trim()).filter(Boolean)
          : [],
        options_swot: mergedSwots,
      };

      res.json(responsePayload);
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MMT Review Prioritizer server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
