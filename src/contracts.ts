/**
 * UI contracts = the local MCP tool payloads. One shaping layer for
 * chat and UI: these schemas are the tool layer's own, re-exported
 * here so the UI validates exactly what the tools emit.
 */
export {
  candlesPayloadSchema,
  evaluateToolPayloadSchema as evaluatePayloadSchema,
  indicatorsPayloadSchema,
  macroPayloadSchema,
  quotePayloadSchema,
  screenToolPayloadSchema as screenPayloadSchema,
  type CandlesPayload,
  type EvaluateToolPayload as EvaluatePayload,
  type IndicatorsPayload,
  type MacroPayload,
  type QuotePayload,
  type ScreenToolPayload as ScreenPayload,
} from './mcpTools'

import {
  candlesPayloadSchema,
  evaluateToolPayloadSchema,
  indicatorsPayloadSchema,
  macroPayloadSchema,
  quotePayloadSchema,
  screenToolPayloadSchema,
} from './mcpTools'
import {
  deletePayloadSchema,
  savePayloadSchema,
  savedListPayloadSchema,
  strategyEvaluationSchema,
  validatePayloadSchema,
} from './strategyTools'

export {
  deletePayloadSchema,
  savePayloadSchema,
  savedListPayloadSchema,
  strategyEvaluationSchema,
  validatePayloadSchema,
  type DeletePayload,
  type SavePayload,
  type SavedListPayload,
  type StrategyEvaluationPayload,
  type ValidatePayload,
} from './strategyTools'

import { onboardingPayloadSchema } from './onboardingTools'
import { fcfGrowthPayloadSchema, sectorHypePayloadSchema } from './widgetTools'
import { backtestPayloadSchema } from './backtestTools'
import { sellCheckPayloadSchema } from './sellCheck'
import { newsDynamicsPayloadSchema, portfolioPayloadSchema, positionAlertsPayloadSchema, recordBuyPayloadSchema, recordSalePayloadSchema, sellPlanPayloadSchema } from './portfolioTools'
import { listThesesPayloadSchema, saveThesisPayloadSchema, thesisAssessmentPayloadSchema } from './thesisTools'
import { macroStatePayloadSchema, recordMacroSnapshotPayloadSchema } from './macroState'
import { insiderPayloadSchema } from './insiderTools'
import { candidatePacketSchema, clearVetoPayloadSchema } from './candidatePacket'

export { onboardingPayloadSchema, type OnboardingPayload } from './onboardingTools'
export { fcfGrowthPayloadSchema, sectorHypePayloadSchema, type FcfGrowthPayload, type SectorHypePayload } from './widgetTools'
export { backtestPayloadSchema, type BacktestPayload } from './backtestTools'
export { sellCheckPayloadSchema, type SellCheckPayload } from './sellCheck'
export {
  newsDynamicsPayloadSchema, portfolioPayloadSchema, positionAlertsPayloadSchema, recordBuyPayloadSchema, recordSalePayloadSchema, sellPlanPayloadSchema,
  type NewsDynamicsPayload, type PortfolioPayload, type PositionAlertsPayload, type RecordBuyPayload, type RecordSalePayload, type SellPlanPayload,
} from './portfolioTools'
export {
  listThesesPayloadSchema, saveThesisPayloadSchema, thesisAssessmentPayloadSchema,
  type ListThesesPayload, type SaveThesisPayload, type ThesisAssessmentPayload,
} from './thesisTools'
export { macroStatePayloadSchema, recordMacroSnapshotPayloadSchema, type MacroStatePayload, type RecordMacroSnapshotPayload } from './macroState'
export { insiderPayloadSchema, type InsiderPayload } from './insiderTools'
export { candidatePacketSchema, clearVetoPayloadSchema, type CandidatePacket } from './candidatePacket'

export const toolSchemas = {
  screen_stocks: screenToolPayloadSchema,
  get_candles: candlesPayloadSchema,
  get_onboarding_state: onboardingPayloadSchema,
  save_onboarding_answers: onboardingPayloadSchema,
  show_fcf_growth: fcfGrowthPayloadSchema,
  show_sector_hype: sectorHypePayloadSchema,
  backtest_strategy: backtestPayloadSchema,
  record_buy: recordBuyPayloadSchema,
  record_sale: recordSalePayloadSchema,
  set_sell_reasons: sellPlanPayloadSchema,
  get_portfolio: portfolioPayloadSchema,
  check_position_alerts: positionAlertsPayloadSchema,
  get_news_dynamics: newsDynamicsPayloadSchema,
  save_thesis: saveThesisPayloadSchema,
  list_theses: listThesesPayloadSchema,
  get_thesis: thesisAssessmentPayloadSchema,
  record_thesis_assessment: thesisAssessmentPayloadSchema,
  retire_thesis: thesisAssessmentPayloadSchema,
  get_macro_state: macroStatePayloadSchema,
  record_macro_snapshot: recordMacroSnapshotPayloadSchema,
  get_quote: quotePayloadSchema,
  get_insider_activity: insiderPayloadSchema,
  get_candidate_packet: candidatePacketSchema,
  clear_veto: clearVetoPayloadSchema,
  evaluate_sell_check: sellCheckPayloadSchema,
  evaluate_ticker: evaluateToolPayloadSchema,
  get_indicators: indicatorsPayloadSchema,
  get_macro_snapshot: macroPayloadSchema,
  validate_strategy: validatePayloadSchema,
  evaluate_strategy: strategyEvaluationSchema,
  list_saved_strategies: savedListPayloadSchema,
  save_strategy: savePayloadSchema,
  delete_strategy: deletePayloadSchema,
} as const

export type ToolName = keyof typeof toolSchemas
