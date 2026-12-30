import { signup } from "@/services/api";

const signUp = async (email: string, password: string) => {
  const user = await signup(email, password);
  return user.id;
};

export default signUp;
