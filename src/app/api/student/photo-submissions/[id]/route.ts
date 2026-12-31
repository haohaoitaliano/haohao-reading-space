import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { getAuthContext } from "@/lib/auth";
import { getCurrentLearningSpace } from "@/lib/learning-space";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type RouteProps = { params: Promise<{ id: string }> };

export async function DELETE(_: NextRequest, { params }: RouteProps) {
  const auth = await getAuthContext();
  if (!auth || auth.profile.role !== "student" || auth.profile.status !== "active") {
    return NextResponse.json({ success: false, message: "请先以学生身份登录。" }, { status: 401 });
  }
  const { id } = await params;
  const camp = await getCurrentLearningSpace(auth.profile.id);
  if (camp.state !== "ok") return NextResponse.json({ success: false, message: "请先选择当前训练营。" }, { status: 403 });
  const supabase = await createSupabaseServerClient();
  const { data: removed, error } = await supabase.rpc("remove_legacy_student_submission", {
    target_submission_id: id, target_camp_id: camp.camp.id, target_kind: "photo",
  });
  if (error || !removed) return NextResponse.json({ success: false, message: "照片提交不存在或无权管理。" }, { status: 403 });
  revalidatePath("/home");
  revalidatePath("/progress");
  revalidatePath("/teacher/submissions");
  revalidatePath("/teacher/progress");
  return NextResponse.json({ success: true, message: "此次照片提交已删除，可以重新提交。" });
}
