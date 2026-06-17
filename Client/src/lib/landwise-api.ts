import axios from 'axios';
import { API_BASE_URL as ROOT } from './api';

const API_BASE_URL = `${ROOT}/api/v1/landwise`;

export const landwiseApi = {
  // Projects
  getProjects: async () => {
    const response = await axios.get(`${API_BASE_URL}/projects`);
    return response.data;
  },
  getProject: async (id: string) => {
    const response = await axios.get(`${API_BASE_URL}/projects/${id}`);
    return response.data;
  },
  createProject: async (data: any) => {
    const response = await axios.post(`${API_BASE_URL}/projects`, data);
    return response.data;
  },

  listLegalAdvisors: async () => {
    const response = await axios.get(`${API_BASE_URL}/legal-advisors`);
    return response.data;
  },

  // Parcels
  getParcels: async (projectId: string, filters: any = {}) => {
    const response = await axios.get(`${API_BASE_URL}/projects/${projectId}/parcels`, { params: filters });
    return response.data;
  },
  createParcel: async (projectId: string, data: any) => {
    const response = await axios.post(`${API_BASE_URL}/projects/${projectId}/parcels`, data);
    return response.data;
  },
  getParcel: async (id: string) => {
    const response = await axios.get(`${API_BASE_URL}/parcels/${id}`);
    return response.data;
  },
  updateParcel: async (id: string, data: any) => {
    const response = await axios.patch(`${API_BASE_URL}/parcels/${id}`, data);
    return response.data;
  },
  analyzeParcel: async (parcelId: string, limit?: number) => {
    let url = `${API_BASE_URL}/parcels/${parcelId}/analyze`;
    if (limit !== undefined && limit !== null) {
      url += `?limit=${limit}`;
    }
    const response = await axios.post(url);
    return response.data;
  },
  deleteParcel: async (id: string) => {
    const response = await axios.delete(`${API_BASE_URL}/parcels/${id}`);
    return response.data;
  },

  // Documents
  listDocuments: async (parcelId: string) => {
    const response = await axios.get(`${API_BASE_URL}/parcels/${parcelId}/documents`);
    return response.data;
  },
  uploadDocument: async (parcelId: string, formData: FormData) => {
    const response = await axios.post(`${API_BASE_URL}/parcels/${parcelId}/documents`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
    return response.data;
  },

  // Bulk Intake (auto-segregation by survey/subdivision)
  intakeUpload: async (projectId: string, files: File[]): Promise<Response> => {
    const formData = new FormData();
    files.forEach((f) => formData.append("files", f));
    const response = await fetch(`${API_BASE_URL}/projects/${projectId}/intake`, {
      method: "POST",
      body: formData,
    });
    if (!response.ok || !response.body) {
      throw new Error(`Intake upload failed (${response.status})`);
    }
    return response;
  },
  getIntakeBatch: async (batchId: string) => {
    const response = await axios.get(`${API_BASE_URL}/intake/${batchId}`);
    return response.data;
  },
  commitIntake: async (batchId: string, body: { groups: any[] }) => {
    const response = await axios.post(`${API_BASE_URL}/intake/${batchId}/commit`, body);
    return response.data;
  },

  // Checklist
  getChecklist: async (parcelId: string) => {
    const response = await axios.get(`${API_BASE_URL}/parcels/${parcelId}/checklist`);
    return response.data;
  },
  updateChecklistVerdict: async (itemId: string, data: any) => {
    const response = await axios.patch(`${API_BASE_URL}/checklist/${itemId}`, data);
    return response.data;
  },

  // Risks
  getRisks: async (parcelId: string) => {
    const response = await axios.get(`${API_BASE_URL}/parcels/${parcelId}/risks`);
    return response.data;
  },
  actionRisk: async (riskId: string, data: any) => {
    const response = await axios.patch(`${API_BASE_URL}/risks/${riskId}/action`, data);
    return response.data;
  },

  // Opinion
  getOpinion: async (parcelId: string) => {
    const response = await axios.get(`${API_BASE_URL}/parcels/${parcelId}/opinion`);
    return response.data;
  },
  createOpinionDraft: async (parcelId: string) => {
    const response = await axios.post(`${API_BASE_URL}/parcels/${parcelId}/opinion`);
    return response.data;
  },
  updateOpinionSection: async (sectionId: string, data: any) => {
    const response = await axios.patch(`${API_BASE_URL}/opinion-sections/${sectionId}`, data);
    return response.data;
  },
  signOpinion: async (parcelId: string) => {
    const response = await axios.post(`${API_BASE_URL}/parcels/${parcelId}/opinion/sign`);
    return response.data;
  },

  // Dashboard & Audit
  getDashboardStats: async (projectId: string) => {
    const response = await axios.get(`${API_BASE_URL}/dashboard/${projectId}`);
    return response.data;
  },
  getAuditTrail: async (parcelId: string) => {
    const response = await axios.get(`${API_BASE_URL}/parcels/${parcelId}/audit`);
    return response.data;
  },
  getTimeline: async (parcelId: string) => {
    const response = await axios.get(`${API_BASE_URL}/parcels/${parcelId}/timeline`);
    return response.data;
  },
  getHierarchy: async (parcelId: string) => {
    const response = await axios.get(`${API_BASE_URL}/parcels/${parcelId}/hierarchy`);
    return response.data;
  },

  // Resolve a parcel from an analysis request_id. Used by HierarchyPage when
  // it lands without ?parcelId in the URL (e.g. arriving from /verify) so the
  // Notes Hub can still query annotations for the parcel.
  getParcelByRequest: async (requestId: string) => {
    const response = await axios.get(`${API_BASE_URL}/parcels/by-request/${requestId}`);
    return response.data;
  },

  // Annotations & Forensic Data
  getAnnotations: async (parcelId: string) => {
    const response = await axios.get(`${API_BASE_URL}/parcels/${parcelId}/annotations`);
    return response.data;
  },
  getAnnotationsSummary: async (parcelId: string) => {
    const response = await axios.get(`${API_BASE_URL}/parcels/${parcelId}/annotations/summary`);
    return response.data;
  },
  createAnnotation: async (parcelId: string, data: any) => {
    const response = await axios.post(`${API_BASE_URL}/parcels/${parcelId}/annotations`, data);
    return response.data;
  },
  deleteAnnotation: async (annotationId: string) => {
    const response = await axios.delete(`${API_BASE_URL}/annotations/${annotationId}`);
    return response.data;
  },
  
  // Data Cleanup
  wipeSurveyData: async (parcelId: string) => {
    const response = await axios.post(`http://localhost:8000/api/v1/landwise/wipe-survey-data/${parcelId}`);
    return response.data;
  },

  generateReport: async (parcelId: string) => {
    const response = await axios.post(`${API_BASE_URL}/parcels/${parcelId}/report`);
    return response.data;
  }
};

