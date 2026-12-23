import { NextRequest, NextResponse } from 'next/server'
import {
    verifyApiKey,
    verifyAdminAccess,
    isAdminEndpoint,
    isPublicEndpoint,
    unauthorizedResponse,
    forbiddenResponse
} from '@/lib/auth'
import { isSessionTokenValid } from '@/lib/user-auth'

export const config = {
    matcher: [
        // Match all pages except static files and _next
        '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
        // APIs com segmento dinâmico terminado em extensão também passam aqui.
        '/api/:path*',
        // Server actions podem ser chamadas por qualquer caminho de página.
        { source: '/:path*', has: [{ type: 'header', key: 'next-action' }] },
    ],
}

// Rotas de API públicas ficam em lib/auth.ts (PUBLIC_ENDPOINTS).
const PUBLIC_PAGES = ['/login', '/debug-auth']

// Chamadas que o instalador faz logo depois do redeploy, ainda sem login:
// o status do deploy exige o token Vercel de quem chama; init-company só copia variáveis de ambiente.
const POST_DEPLOY_APIS = ['/api/setup/save-env', '/api/setup/init-company']

const under = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`)

export async function proxy(request: NextRequest) {
    const pathname = request.nextUrl.pathname

    // Allow OPTIONS requests for CORS preflight
    if (request.method === 'OPTIONS') {
        return NextResponse.next()
    }

    // ==========================================================================
    // BOOTSTRAP CHECK - Redirect to setup if not configured
    // ==========================================================================
    const hasMasterPassword = !!process.env.MASTER_PASSWORD
    const isSetupComplete = !!process.env.SETUP_COMPLETE
    const isRead = request.method === 'GET' || request.method === 'HEAD'
    // Cookie presente não basta: o token precisa existir no banco.
    const hasSession = () => isSessionTokenValid(request.cookies.get('smartzap_session')?.value)
    // Com senha e banco configurados já dá para fazer login: o instalador deixa de ser anônimo.
    const installerLocked = hasMasterPassword &&
        !!process.env.NEXT_PUBLIC_SUPABASE_URL && !!process.env.SUPABASE_SERVICE_ROLE_KEY

    // If not configured and not already on setup, redirect immediately
    if (!hasMasterPassword) {
        if (!pathname.startsWith('/setup') && !pathname.startsWith('/api')) {
            const setupUrl = new URL('/setup/start', request.url)
            return NextResponse.redirect(setupUrl)
        }
    }

    // If configured but setup not complete (company info missing), go to wizard
    if (hasMasterPassword && !isSetupComplete) {
        if (!pathname.startsWith('/setup') && !pathname.startsWith('/api') && !pathname.startsWith('/debug') && pathname !== '/login') {
            const wizardUrl = new URL('/setup/wizard?resume=true', request.url)
            return NextResponse.redirect(wizardUrl)
        }
    }

    // If configured and on OLD bootstrap setup, redirect to login or new start?
    // Actually, if configured, we might want to allow /setup/start if user WANTS to fix envs.
    // But generally, the legacy logic redirected to login.
    // Let's REMOVE the forced redirect to login if /setup/bootstrap is visited, 
    // because we renamed it to /setup/start and we want to allow re-configuration if needed.
    // However, we should block /setup/bootstrap (old) to avoid 404? No, it's 404 anyway.

    // ==========================================================================
    // API Routes - Use API Key authentication
    // ==========================================================================
    if (pathname.startsWith('/api/')) {
        if (isPublicEndpoint(pathname)) {
            return NextResponse.next()
        }

        if (under(pathname, '/api/setup')) {
            if (!installerLocked || (isRead && POST_DEPLOY_APIS.includes(pathname))) {
                return NextResponse.next()
            }
        }

        // Admin endpoints require admin-level access
        if (isAdminEndpoint(pathname)) {
            const adminAuth = await verifyAdminAccess(request)

            if (!adminAuth.valid) {
                return adminAuth.error?.includes('Admin')
                    ? forbiddenResponse(adminAuth.error)
                    : unauthorizedResponse(adminAuth.error)
            }

            return NextResponse.next()
        }

        // Check for user session cookie (for browser API calls)
        if (await hasSession()) {
            return NextResponse.next()
        }

        // All other API endpoints require at least API key
        const authResult = await verifyApiKey(request)

        if (!authResult.valid) {
            return unauthorizedResponse(authResult.error)
        }

        return NextResponse.next()
    }

    // ==========================================================================
    // Page Routes - Use Session Cookie authentication
    // ==========================================================================

    // Páginas públicas só valem para leitura: POST em página é server action.
    const anonymousAllowed =
        PUBLIC_PAGES.some(page => under(pathname, page)) ||
        under(pathname, '/setup/deploying') ||
        (!installerLocked && under(pathname, '/setup'))
    if (isRead && !request.headers.has('next-action') && anonymousAllowed) {
        return NextResponse.next()
    }

    if (!(await hasSession())) {
        const loginUrl = new URL('/login', request.url)
        loginUrl.searchParams.set('redirect', pathname + request.nextUrl.search)
        return NextResponse.redirect(loginUrl)
    }

    return NextResponse.next()
}
