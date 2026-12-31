import { NextResponse, type NextRequest } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { getCurrentLearningSpace } from "@/lib/learning-space";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type RouteProps = { params: Promise<{ id: string }> };

function failure(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

export async function DELETE(_: NextRequest, { params }: RouteProps) {
  const auth = await getAuthContext();
  if (!auth || auth.profile.role !== "student" || auth.profile.status !== "active") {
    return failure("请先以学生身份登录。", 401);
  }

  const { id } = await params;
  const camp = await getCurrentLearningSpace(auth.profile.id);
  if (camp.state !== "ok") return failure("请先选择当前训练营。", 403);
  const supabase = await createSupabaseServerClient();
  const { data: removed, error } = await supabase.rpc("remove_legacy_student_submission", {
    target_submission_id: id, target_camp_id: camp.camp.id, target_kind: "recording",
  });
  if (error || !removed) return failure("此次提交不存在或无权删除。", 403);

  return NextResponse.json({ success: true, message: "此次提交已删除，可以重新提交。" });
}
