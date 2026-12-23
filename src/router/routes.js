const routes = [
  {
    path: '/',
    component: () => import('@/layouts/MainLayout.vue'),
    children: [
      { path: '', component: () => import('@/pages/PowerPage.vue') },
      { path: 'dashboard', component: () => import('@/pages/DashboardPage.vue') },
    ],
  },
  { path: '/:catchAll(.*)*', redirect: '/' },
]
export default routes
