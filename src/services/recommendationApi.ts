import { featureRequest } from './featureApi';
import type { Recommendation, MlModelStatus } from '../types/recommendation';
import type { AutomationRuleInput } from '../types/automation';

const path = (homeId: string) => `/homes/${homeId}/recommendations`;

export const getRecommendations = (homeId: string) =>
  featureRequest<Recommendation[]>(path(homeId));

export const getTopRecommendation = (homeId: string) =>
  featureRequest<Recommendation | null>(`${path(homeId)}/top`);

export const generateRecommendations = (homeId: string, from: string, to: string) =>
  featureRequest<Recommendation[]>(`${path(homeId)}/generate?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { method: 'POST' });

export const resolveRecommendation = (homeId: string, recommendationId: string, action: 'approve' | 'reject' | 'dismiss') =>
  featureRequest<Recommendation>(`${path(homeId)}/${recommendationId}/${action}`, { method: 'POST' });

/** Accepts with the rule the user edited from the recommendation instead of the proposed one. */
export const approveWithRule = (homeId: string, recommendationId: string, rule: AutomationRuleInput) =>
  featureRequest<Recommendation>(`${path(homeId)}/${recommendationId}/approve`, { method: 'POST', body: JSON.stringify(rule) });

export const getModelStatus = (homeId: string) =>
  featureRequest<MlModelStatus>(`${path(homeId)}/model-status`);

export const retrainModel = (homeId: string) =>
  featureRequest<MlModelStatus>(`${path(homeId)}/retrain`, { method: 'POST' });
