// 项目空间端点（0.23 LoopForge Project 对齐 MVP）：列表/创建/更新/删除。
// 可见性（creator + 团队共享 / admin 全量）在服务层收敛；前端只管展示与切换。
import type {
  CreateProjectReq,
  DeleteProjectReq,
  DeleteProjectView,
  ProjectListView,
  ProjectView,
  UpdateProjectReq,
} from '../types/api';
import { BASE, get, post } from './client';

export function listProjects(): Promise<ProjectListView> {
  return get(`${BASE}/projects`);
}

export function createProject(req: CreateProjectReq): Promise<ProjectView> {
  return post(`${BASE}/projects`, req);
}

export function updateProject(id: string, req: Omit<UpdateProjectReq, 'id'>): Promise<ProjectView> {
  return post(`${BASE}/projects/${encodeURIComponent(id)}/update`, req);
}

export function deleteProject(id: string): Promise<DeleteProjectView> {
  return post(`${BASE}/projects/${encodeURIComponent(id)}/delete`, {} as DeleteProjectReq);
}